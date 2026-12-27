import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../db/client';

/**
 * Sign-ins and links for setting a password open the app to whoever holds them, and are of no use in another copy.
 * Phones are tied to a sign-in. Which server does the work belongs to the running servers.
 */
const LEFT_OUT = ['sessions', 'verifications', 'push_subscriptions', 'job_leases'];
const AT_ONCE = 500;
/** Rows hold long texts at most, so this keeps one statement to a few megabytes. */
const MOST_CHARACTERS = 4_000_000;

/** Both databases answer with the same rows, but wrapped differently. */
export async function ask<T>(db: Db, query: SQL): Promise<T[]> {
  const answer = (await db.execute(query)) as unknown as T[] | { rows: T[] };
  return Array.isArray(answer) ? [...answer] : answer.rows;
}
const named = (name: string) => sql.identifier(name);

/** The layout the database has now. */
export async function layoutOf(db: Db): Promise<number> {
  const [prepared] = await ask<{ there: boolean }>(db, sql`select to_regclass('drizzle.__drizzle_migrations') is not null as there`);
  if (!prepared!.there) throw new Error('This database is empty. The app prepares it when it first starts.');
  const [last] = await ask<{ at: string }>(db, sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`);
  return Number(last!.at);
}

async function allTables(db: Db): Promise<string[]> {
  const rows = await ask<{ name: string }>(db, sql`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by c.relname`);
  return rows.map((r) => r.name);
}
export const tablesOf = async (db: Db): Promise<string[]> => (await allTables(db)).filter((n) => !LEFT_OUT.includes(n));

/** The first table that holds anything. Every table is looked at, also those that are never copied. */
export async function firstFilled(db: Db): Promise<string | null> {
  // Asked of the database, as an older layout does not have all of them yet.
  for (const name of (await allTables(db)).filter((n) => n !== 'job_leases')) {
    const [found] = await ask<{ there: boolean }>(db, sql`select exists (select 1 from ${named(name)}) as there`);
    if (found!.there) return name;
  }
  return null;
}

/** All rows as JSON, written by the database itself so that no value changes on the way. Call inside a transaction. */
export async function* rowsOf(tx: Db, table: string): AsyncGenerator<string[]> {
  const cursor = named(`copy_${table}`);
  await tx.execute(sql`declare ${cursor} no scroll cursor for select row_to_json(t)::text as row from ${named(table)} t`);
  for (;;) {
    const rows = await ask<{ row: string }>(tx, sql`fetch ${sql.raw(String(AT_ONCE))} from ${cursor}`);
    if (rows.length) yield rows.map((r) => r.row);
    if (rows.length < AT_ONCE) break;
  }
  await tx.execute(sql`close ${cursor}`);
}

async function columnsOf(db: Db, table: string): Promise<{ name: string; counter: string | null }[]> {
  return ask(db, sql`
    select a.attname as name, pg_get_serial_sequence(format('public.%I', ${table}::text), a.attname) as counter
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = ${table} and a.attnum > 0 and not a.attisdropped order by a.attnum`);
}

/** Fills an empty database. Call inside a transaction; `finish` checks that everything fits together. */
export class Filler {
  readonly counts = new Map<string, number>();
  private columns = new Map<string, { name: string; counter: string | null }[]>();
  private links: { table: string; name: string }[] = [];
  private constructor(private tx: Db) {}

  static async start(tx: Db): Promise<Filler> {
    const filler = new Filler(tx);
    // Tables point at each other in circles, so what they point at is only looked for once all rows are there.
    filler.links = await ask(tx, sql`
      select r.relname as table, c.conname as name from pg_constraint c join pg_class r on r.oid = c.conrelid join pg_namespace n on n.oid = r.relnamespace
      where n.nspname = 'public' and c.contype = 'f' and not c.condeferrable`);
    for (const l of filler.links) await tx.execute(sql`alter table ${named(l.table)} alter constraint ${named(l.name)} deferrable initially deferred`);
    for (const t of await tablesOf(tx)) {
      filler.columns.set(t, await columnsOf(tx, t));
      filler.counts.set(t, 0);
    }
    return filler;
  }

  /** `rows` are as `rowsOf` gave them. */
  async add(table: string, rows: string[]): Promise<void> {
    const columns = this.columns.get(table);
    if (!columns) throw new Error(`There is no table called "${table}" here.`);
    const names = sql.join(columns.map((c) => named(c.name)), sql`, `);
    for (let at = 0; at < rows.length; ) {
      let size = 0;
      let end = at;
      while (end < rows.length && (end === at || size + rows[end]!.length <= MOST_CHARACTERS)) size += rows[end++]!.length;
      await this.tx.execute(sql`insert into ${named(table)} (${names}) select ${names} from json_populate_recordset(null::${named(table)}, (${`[${rows.slice(at, end).join(',')}]`}::text)::json)`);
      at = end;
    }
    this.counts.set(table, this.counts.get(table)! + rows.length);
  }

  has = (table: string, column: string): boolean => this.columns.get(table)?.some((c) => c.name === column) ?? false;

  async finish(): Promise<void> {
    const { tx, links, counts, columns } = this;
    await tx.execute(sql`set constraints all immediate`);
    for (const l of links) await tx.execute(sql`alter table ${named(l.table)} alter constraint ${named(l.name)} not deferrable`);
    for (const [table, expected] of counts) {
      const [there] = await ask<{ n: string }>(tx, sql`select count(*)::text as n from ${named(table)}`);
      if (Number(there!.n) !== expected) throw new Error(`"${table}" has ${there!.n} rows instead of ${expected}.`);
      // New rows go on counting after the copied ones.
      for (const { name, counter } of columns.get(table)!) {
        if (counter) await tx.execute(sql`select setval(${counter}::regclass, coalesce(max(${named(name)}), 1), max(${named(name)}) is not null) from ${named(table)}`);
      }
    }
    // A copy never sends what the first one was about to send.
    // In an older layout these may not exist yet; nothing waits there.
    if (this.has('email_outbox', 'status')) await tx.execute(sql`update email_outbox set status = 'kept', next_at = null where status = 'waiting'`);
    if (this.has('webhook_deliveries', 'status')) await tx.execute(sql`update webhook_deliveries set status = 'failed', error = 'It was not sent, because the data was moved.', next_at = null, finished_at = now() where status = 'waiting'`);
  }
}

/** Everything as it was at one moment, while others go on saving. */
export const atOneMoment = <T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> => db.transaction((tx) => fn(tx as Db), { isolationLevel: 'repeatable read', accessMode: 'read only' });
