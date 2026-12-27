import { and, eq, gt, inArray, isNotNull, lt, notExists, or, sum } from 'drizzle-orm';
import type { PublicFile } from '../../../shared/contracts/portal';
import type { Clock } from '../../core/clock';
import { lockOrg, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { invalid } from '../../core/records';
import type { Storage } from '../../core/storage';
import type { Db } from '../../db/client';
import { fileLinks, files } from '../../db/schema/files';
import { saveFile } from './service';

const DAY_MS = 86_400_000;
const BYTES_A_DAY = 500 * 1024 * 1024;

/** Which public link a file came through. */
export type Source = { portalId: string } | { shareId: string };
const from = (s: Source) => ('portalId' in s ? eq(files.portalId, s.portalId) : eq(files.shareId, s.shareId));
const notUsed = (db: Db) => notExists(db.select().from(fileLinks).where(eq(fileLinks.fileId, files.id)));

/** These links are open to anyone, so what one of them takes in a day is limited. */
export async function requireRoom(ctx: Ctx, source: Source): Promise<void> {
  const since = new Date(ctx.now().getTime() - DAY_MS);
  const [row] = await ctx.db.select({ bytes: sum(files.size) }).from(files).where(and(from(source), gt(files.createdAt, since)));
  if (Number(row?.bytes ?? 0) >= BYTES_A_DAY) throw new AppError('rate_limited', 'This form cannot take more files today. Please try again tomorrow.');
}

export async function keepSent(ctx: Ctx, storage: Storage, source: Source, name: string, data: Buffer): Promise<PublicFile> {
  const saved = await saveFile(ctx, storage, name, data, source);
  return { id: saved.id, name: saved.name };
}

/** Only what was sent through this very link, and only once: knowing an id must not open anyone else's file. */
export async function checkSent(tx: Ctx, source: Source, field: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  if ((await tx.db.$count(files, and(from(source), inArray(files.id, ids), notUsed(tx.db)))) !== ids.length) throw invalid(field, 'A file was not found. Please add it again.');
}

/** Removes files sent by people who then never sent what they were for. */
export async function removeUnusedFiles({ db, storage, clock }: { db: Db; storage: Storage; clock: Clock }): Promise<void> {
  const unused = and(
    or(isNotNull(files.portalId), isNotNull(files.shareId)),
    lt(files.createdAt, new Date(clock.now().getTime() - DAY_MS)),
    notUsed(db),
  );
  for (const { orgId } of await db.selectDistinct({ orgId: files.organizationId }).from(files).where(unused)) {
    // Locked like any other change, so that something being sent right now keeps its files.
    const removed = await db.transaction(async (tx) => {
      await lockOrg(tx as Db, orgId);
      const found = (await tx.select({ id: files.id }).from(files).where(and(eq(files.organizationId, orgId), unused))).map((f) => f.id);
      if (found.length) await tx.delete(files).where(inArray(files.id, found));
      return found;
    });
    for (const id of removed) await Promise.all([storage.delete(id), storage.delete(`${id}-thumb`)]);
  }
}
