import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import type { Clock } from '../../core/clock';
import { isKey, type Storage } from '../../core/storage';
import { layouts, openDb, type Db } from '../../db/client';
import { ArchiveWriter, readArchive } from './archive';
import { ask, atOneMoment, Filler, firstFilled, layoutOf, rowsOf, tablesOf } from './tables';

const ENDING = '.hicbackup';
const NAME = /^hic-\d{4}-\d{2}-\d{2}T\d{6}Z\.hicbackup$/;
const DAY = 24 * 3600_000;

async function bytesOf(stream: Readable): Promise<Buffer> {
  const all: Buffer[] = [];
  for await (const piece of stream) all.push(piece as Buffer);
  return Buffer.concat(all);
}

export interface Contents {
  rows: number;
  files: number;
  /** Named in the database, but not where files are kept. */
  missing: number;
}

/** The whole app in one file: every organization, with its pictures and files. */
export async function makeBackup({ db, storage, clock }: { db: Db; storage: Storage; clock: Clock }, dir: string): Promise<Contents & { path: string }> {
  await mkdir(dir, { recursive: true });
  const at = clock.now();
  const path = join(dir, `hic-${at.toISOString().replace(/\.\d+Z$/, 'Z').replaceAll(':', '')}${ENDING}`);
  const archive = new ArchiveWriter(path);
  try {
    const tables: Record<string, number> = {};
    const files = await atOneMoment(db, async (tx) => {
      await archive.start(await layoutOf(tx), at);
      for (const table of await tablesOf(tx)) {
        tables[table] = 0;
        for await (const rows of rowsOf(tx, table)) {
          await archive.add({ kind: 'rows', table, rows });
          tables[table] += rows.length;
        }
      }
      return ask<{ id: string; type: string; small: boolean }>(tx, sql`select id::text as id, type, has_thumbnail as small from files`);
    });
    let kept = 0;
    let missing = 0;
    for (const { id, type, small } of files) {
      for (const [key, as] of [[id, type], ...(small ? [[`${id}-thumb`, 'image/webp']] : [])] as [string, string][]) {
        // One that was deleted a moment ago, or lost long before, must not stop everything else from being kept.
        const data = await storage.read(key).then(bytesOf).catch((err: { code?: string }) => {
          if (err.code === 'ENOENT' || err.code === 'not_found') return null;
          throw err;
        });
        if (!data) missing++;
        else {
          await archive.add({ kind: 'file', key, type: as, data });
          kept++;
        }
      }
    }
    await archive.add({ kind: 'end', tables, files: kept, missing });
    await archive.finish();
    return { path, rows: Object.values(tables).reduce((a, b) => a + b, 0), files: kept, missing };
  } catch (err) {
    await archive.abandon();
    throw err;
  }
}

/** Puts a backup into an empty database. Either all of it is there afterwards, or nothing. */
export async function restoreBackup(path: string, where: { url: string } | { dataDir: string }, storage: Storage): Promise<Contents & { at: string }> {
  const parts = readArchive(path);
  const start = (await parts.next()).value;
  if (start?.kind !== 'start') throw new Error('This backup cannot be used: it is empty.');
  if (!layouts().includes(start.layout)) throw new Error('This backup was made by a newer version of the app. Update the app first.');

  // Filled in the layout it was written in. The steps made since then are taken afterwards, as they would have been.
  const { db, close } = await openDb({ ...where, until: start.layout });
  let contents: Contents | null = null;
  try {
    const filled = await firstFilled(db);
    if (filled) throw new Error(`There is data already ("${filled}" is not empty). A backup can only be put into an empty database, so that nothing is lost.`);
    if ((await layoutOf(db)) !== start.layout) throw new Error('This empty database was already prepared by a newer version of the app than the backup. Use a new one.');
    await db.transaction(async (tx) => {
      const filler = await Filler.start(tx as Db);
      let files = 0;
      for await (const part of parts) {
        if (part.kind === 'rows') await filler.add(part.table, part.rows);
        if (part.kind === 'file') {
          if (!isKey(part.key)) throw new Error('This backup cannot be used: it holds a file with a name that is not allowed.');
          await storage.put(part.key, part.data, part.type);
          files++;
        }
        if (part.kind === 'end') {
          for (const [table, n] of Object.entries(part.tables)) if (filler.counts.get(table) !== n) throw new Error(`This backup cannot be used: "${table}" is not complete.`);
          if (files !== part.files) throw new Error('This backup cannot be used: some files are missing in it.');
          contents = { rows: [...filler.counts.values()].reduce((a, b) => a + b, 0), files, missing: part.missing };
        }
      }
      if (!contents) throw new Error('This backup cannot be used: it ends in the middle.');
      await filler.finish();
      // It may be a trial copy, which must not tell other programs about things.
      if (filler.has('webhooks', 'active')) await tx.execute(sql`update webhooks set active = false`);
    });
  } finally {
    await parts.return(undefined);
    await close();
  }
  const opened = await openDb(where);
  await opened.close();
  return { ...contents!, at: start.at };
}

/** One each day, and only the newest ones are kept. Files with other names are never touched. */
export async function backUpDaily(deps: { db: Db; storage: Storage; clock: Clock }, { dir, keep }: { dir: string; keep: number }): Promise<void> {
  await mkdir(dir, { recursive: true });
  // Left behind when the app was stopped in the middle of one.
  for (const n of await readdir(dir)) if (n.endsWith('.part') && NAME.test(n.slice(0, -5))) await rm(join(dir, n), { force: true });
  const list = async () => (await readdir(dir)).filter((n) => NAME.test(n)).sort();
  const newest = (await list()).at(-1);
  if (newest && deps.clock.now().getTime() - (await stat(join(dir, newest))).mtimeMs < DAY) return;
  const { path, rows, files, missing } = await makeBackup(deps, dir);
  console.log(`Backup made: ${path} (${rows} rows, ${files} files${missing ? `, ${missing} files could not be found` : ''}).`);
  for (const old of (await list()).slice(0, -keep)) await rm(join(dir, old), { force: true });
}

/** From one database into an empty one, in one go. */
export async function copyDatabase(from: Db, to: Db): Promise<Map<string, number>> {
  if ((await layoutOf(from)) !== (await layoutOf(to))) throw new Error('The two databases were made by different versions of the app. Start the app once with each, then try again.');
  const filled = await firstFilled(to);
  if (filled) throw new Error(`The new database is not empty ("${filled}" holds data), so nothing was copied.`);
  return atOneMoment(from, (source) =>
    to.transaction(async (tx) => {
      const filler = await Filler.start(tx as Db);
      for (const table of await tablesOf(source)) for await (const rows of rowsOf(source, table)) await filler.add(table, rows);
      await filler.finish();
      return filler.counts;
    }),
  );
}
