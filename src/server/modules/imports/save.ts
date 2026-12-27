import { and, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Ctx } from '../../core/context';
import type { RecordTable } from '../../core/crud';
import { diff } from '../../core/records';
import { activity, type Changes, type SubjectType } from '../../db/schema/activity';
import { codes, recordLinks, type LinkSource, type LinkTarget } from '../../db/schema/links';
import type { locations } from '../../db/schema/locations';
import type { Sheet } from './sheet';

/** Small enough for what one statement can hold: 65,535 values. */
const AT_ONCE = 500;

export async function inChunks<T>(all: T[], run: (some: T[]) => Promise<unknown>): Promise<void> {
  for (let at = 0; at < all.length; at += AT_ONCE) await run(all.slice(at, at + AT_ONCE));
}

/** Adds rows, and replaces those whose id is there already. */
async function put(ctx: Ctx, table: RecordTable, rows: object[]): Promise<void> {
  // The query builder cannot type a table chosen at run time, so it is shown one concrete table instead.
  const t = table as unknown as typeof locations;
  const set = Object.fromEntries(Object.entries(getTableColumns(table as PgTable)).flatMap(([key, c]) => (key === 'id' ? [] : [[key, sql.raw(`excluded."${c.name}"`)]])));
  await inChunks(rows, (some) => ctx.db.insert(t).values(some as (typeof locations.$inferInsert)[]).onConflictDoUpdate({ target: t.id, set }));
}

/** Straight into the history: an import sends no webhooks, notifications or automations. */
export const remember = (ctx: Ctx, subjectType: SubjectType, entries: { id: string; changes?: Changes }[]): Promise<void> =>
  inChunks(entries, (some) =>
    ctx.db.insert(activity).values(some.map(({ id, changes = {} }) => ({ organizationId: ctx.orgId, actorId: ctx.userId || null, subjectType, subjectId: id, verb: 'imported', changes, createdAt: ctx.now() }))),
  );

/** The linked ids of every record of one kind. */
export async function linksOf(ctx: Ctx, fromType: LinkSource): Promise<(id: string, toType: LinkTarget) => string[]> {
  const rows = await ctx.db.select().from(recordLinks).where(and(eq(recordLinks.organizationId, ctx.orgId), eq(recordLinks.fromType, fromType))).orderBy(recordLinks.position);
  const map = new Map<string, string[]>();
  for (const r of rows) {
    const key = r.fromId + r.toType;
    const ids = map.get(key);
    if (ids) ids.push(r.toId);
    else map.set(key, [r.toId]);
  }
  return (id, toType) => map.get(id + toType) ?? [];
}

type Name = (id: string) => string;
interface Link {
  toType: LinkTarget;
  /** What the history calls it. */
  field: string;
  ids: string[] | undefined;
  had: string[];
  name: Name;
}
interface Stored {
  id: string;
  version: number;
}
export interface Entry {
  id: string;
  before: Stored | null;
  values: object;
  links: Link[];
  changes: Changes;
}

/** What a row changes. `names` turns ids into names for the history; `extra` are changes kept elsewhere. */
export function entryOf(id: string, before: Stored | null, values: object, opts: { links?: Link[]; names?: Record<string, Name>; extra?: Changes } = {}): Entry {
  const links = (opts.links ?? []).filter((l) => l.ids && (l.ids.length !== l.had.length || l.ids.some((x) => !l.had.includes(x))));
  if (!before) return { id, before, values, links, changes: {} };
  const changes = diff<object>(before, values);
  for (const [key, name] of Object.entries(opts.names ?? {})) {
    const c = changes[key];
    if (c) changes[key] = { from: c.from ? name(c.from as string) : null, to: c.to ? name(c.to as string) : null };
  }
  for (const l of links) changes[l.field] = { from: l.had.map(l.name), to: l.ids!.map(l.name) };
  return { id, before, values, links, changes: { ...changes, ...opts.extra } };
}

/** Saves what is new or different, with its links, code and history. */
export async function saveEntries(tx: Ctx, sheet: Sheet, type: SubjectType, table: RecordTable, entries: Entry[], defaults: object = {}): Promise<Entry[]> {
  const changed = entries.filter((e) => !e.before || Object.keys(e.changes).length);
  const created = changed.filter((e) => !e.before).length;
  sheet.counts = { created, updated: changed.length - created, unchanged: entries.length - changed.length };
  const now = tx.now();
  await put(tx, table, changed.map(({ id, before, values }) => (before
    ? { ...before, ...given(values), version: before.version + 1, updatedAt: now }
    : { id, organizationId: tx.orgId, createdBy: tx.userId || null, createdAt: now, updatedAt: now, ...defaults, ...given(values) })));
  await saveLinks(tx, type as LinkSource, changed);
  await remember(tx, type, changed);
  return changed;
}
const given = (values: object) => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));

async function saveLinks(tx: Ctx, fromType: LinkSource, entries: Entry[]): Promise<void> {
  const byTarget = new Map<LinkTarget, { id: string; ids: string[]; had: boolean }[]>();
  for (const e of entries) {
    for (const l of e.links) {
      if (!byTarget.has(l.toType)) byTarget.set(l.toType, []);
      byTarget.get(l.toType)!.push({ id: e.id, ids: l.ids!, had: l.had.length > 0 });
    }
  }
  for (const [toType, links] of byTarget) {
    await inChunks(links.filter((l) => l.had), (some) => tx.db.delete(recordLinks).where(and(eq(recordLinks.organizationId, tx.orgId), eq(recordLinks.toType, toType), inArray(recordLinks.fromId, some.map((l) => l.id)))));
    await inChunks(links.flatMap((l) => l.ids.map((toId, position) => ({ organizationId: tx.orgId, fromType, fromId: l.id, toType, toId, position }))), (some) => tx.db.insert(recordLinks).values(some));
  }
}

/** Anyone editing these has to load them again, because their form shows what links to them. */
export async function touch(tx: Ctx, table: RecordTable, ids: Iterable<string>): Promise<void> {
  const t = table as unknown as typeof locations;
  await inChunks([...new Set(ids)], (some) => tx.db.update(t).set({ version: sql`${t.version} + 1`, updatedAt: tx.now() }).where(and(eq(t.organizationId, tx.orgId), inArray(t.id, some))));
}
/** The other ends of links that were added or taken away. */
export const otherEnds = (entries: Entry[], toType: LinkTarget): string[] =>
  entries.flatMap((e) => e.links.filter((l) => l.toType === toType).flatMap((l) => [...l.ids!.filter((x) => !l.had.includes(x)), ...l.had.filter((x) => !l.ids!.includes(x))]));

interface Coded {
  id: string;
  code?: string | undefined;
  line: { at: number; problem(text: string): void };
}
/** Codes belong to one location, asset or part. Says which rows want one that is taken, and returns what saves the rest. */
export async function claimCodes(tx: Ctx, subjectType: 'location' | 'asset' | 'part', items: Coded[]): Promise<() => Promise<void>> {
  const rows = await tx.db.select().from(codes).where(eq(codes.organizationId, tx.orgId));
  const codeOf = new Map(rows.map((r) => [r.subjectId, r.code]));
  const owners = new Map(rows.map((r) => [r.code, r.subjectId]));
  const changing = items.filter((i) => i.code && codeOf.get(i.id) !== i.code);
  // First all old ones go, so that two records can swap theirs.
  for (const i of changing) if (codeOf.has(i.id)) owners.delete(codeOf.get(i.id)!);
  for (const i of changing) {
    if (owners.has(i.code!)) i.line.problem(`The barcode “${i.code}” is already used by another location, asset or part.`);
    else owners.set(i.code!, i.id);
  }
  return async () => {
    await inChunks(changing.filter((i) => codeOf.has(i.id)), (some) => tx.db.delete(codes).where(and(eq(codes.organizationId, tx.orgId), inArray(codes.subjectId, some.map((i) => i.id)))));
    await inChunks(changing, (some) => tx.db.insert(codes).values(some.map((i) => ({ organizationId: tx.orgId, code: i.code!, subjectType, subjectId: i.id }))));
  };
}
