import { mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { holdFolder } from './folder';

/** A database connection or an open transaction; both accept the same queries. */
export type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;
export interface Opened {
  db: Db;
  close(): Promise<void>;
}

const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url));
interface Journal {
  entries: { when: number; tag: string }[];
}
const journal = (): Journal => JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as Journal;
/** When each step of the database's layout was made, oldest first. These name the versions. */
export const layouts = (): number[] => journal().entries.map((e) => e.when);

/** The steps up to a version only, for data that was written by an older app. */
function stepsUntil(version: number): { folder: string; done(): void } {
  const all = journal();
  const entries = all.entries.filter((e) => e.when <= version);
  const folder = mkdtempSync(join(tmpdir(), 'hic-layout-'));
  mkdirSync(join(folder, 'meta'));
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...all, entries }));
  for (const { tag } of entries) copyFileSync(join(migrationsFolder, `${tag}.sql`), join(folder, `${tag}.sql`));
  return { folder, done: () => rmSync(folder, { recursive: true, force: true }) };
}

/**
 * Supabase also offers each table to the internet through an address of its own.
 * With this switched on and no rules made, that address shows nothing. The app owns the tables, so it is not affected.
 */
const CLOSE_TABLES = `do $$ declare t record; begin
  for t in select c.oid::regclass as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity and pg_get_userbyid(c.relowner) = current_user
  loop execute format('alter table %s enable row level security', t.name); end loop;
end $$`;

const isLocal = (host: string) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host);

async function openPostgres(url: string, folder: string | null): Promise<Opened> {
  const address = new URL(url);
  const says = ['ssl', 'sslmode', 'sslrootcert'].some((k) => address.searchParams.has(k));
  const client = postgres(url, {
    // Never in the open over the internet. `?sslmode=verify-full&sslrootcert=file` also checks whose server it is.
    ...(says || isLocal(address.hostname) ? {} : { ssl: 'require' as const }),
    // Small plans allow few connections, and during an update two servers run for a moment.
    max: 5,
    idle_timeout: 60,
    connect_timeout: 30,
    connection: { application_name: 'hic-maintenance' },
    onnotice: () => {},
  });
  try {
    const db = drizzlePostgres(client);
    if (!folder) {
      await client`select 1`;
      return { db: db as unknown as Db, close: () => client.end({ timeout: 10 }) };
    }
    // Two servers may start at the same moment. The lock belongs to one connection, so that connection is kept aside.
    const keeper = await client.reserve();
    try {
      await keeper`select pg_advisory_lock(7150417)`;
      await migratePostgres(db, { migrationsFolder: folder });
      await client.unsafe(CLOSE_TABLES);
    } finally {
      await keeper`select pg_advisory_unlock(7150417)`.catch(() => {});
      keeper.release();
    }
    return { db: db as unknown as Db, close: () => client.end({ timeout: 10 }) };
  } catch (err) {
    await client.end({ timeout: 5 }).catch(() => {});
    throw err;
  }
}

/** `url` selects a Postgres server, `dataDir` a local database folder, and neither an in-memory one. `until` stops at an older layout, and `asItIs` changes nothing at all. */
export async function openDb(opts: { url?: string; dataDir?: string; until?: number; asItIs?: boolean }): Promise<Opened> {
  const steps = opts.until === undefined ? { folder: migrationsFolder, done: () => {} } : stepsUntil(opts.until);
  try {
    if (opts.url) return await openPostgres(opts.url, opts.asItIs ? null : steps.folder);
    if (opts.dataDir) mkdirSync(dirname(opts.dataDir), { recursive: true });
    const letGo = opts.dataDir ? holdFolder(opts.dataDir) : () => {};
    try {
      if (opts.dataDir) mkdirSync(opts.dataDir, { recursive: true });
      const client = new PGlite(opts.dataDir);
      const db = drizzlePglite(client);
      if (!opts.asItIs) await migratePglite(db, { migrationsFolder: steps.folder });
      return {
        db: db as unknown as Db,
        close: async () => {
          await client.close();
          letGo();
        },
      };
    } catch (err) {
      letGo();
      throw err;
    }
  } finally {
    steps.done();
  }
}
