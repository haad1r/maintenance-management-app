import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { RecordRef } from '../../shared/contracts/common';
import type { Entity } from '../../shared/permissions';
import type { Changes } from '../db/schema/activity';
import type { locations } from '../db/schema/locations';
import { recordActivity } from './activity';
import { inTx, scoped, type Ctx } from './context';
import { requireOwnOrAny, requirePermission } from './permissions';
import { diff, invalid, notFound, stale } from './records';
import { workOrderAudience } from './visibility';

/** Any table with the shared record columns. */
export type RecordTable = PgTable & { id: PgColumn; organizationId: PgColumn; deletedAt: PgColumn };
type RowOf<T extends RecordTable> = T['$inferSelect'] & { id: string; createdBy: string | null; version: number };

// The query builder cannot type a table chosen at run time, so it is shown one concrete table instead.
const concrete = (table: RecordTable) => table as unknown as typeof locations;

export async function findRecord<T extends RecordTable>(ctx: Ctx, table: T, id: string, lock = false): Promise<RowOf<T>> {
  const query = ctx.db.select().from(concrete(table)).where(and(scoped(ctx, table), eq(table.id, id)));
  const [row] = await (lock ? query.for('update') : query);
  if (!row) throw notFound();
  return row as unknown as RowOf<T>;
}

/** `check` runs before the row is saved and `after` saves links and files, all in one transaction. */
export function createRecord<T extends RecordTable>(
  ctx: Ctx,
  entity: Entity,
  table: T,
  values: Partial<T['$inferInsert']>,
  check: (tx: Ctx) => Promise<unknown>,
  after: (tx: Ctx, row: RowOf<T>) => Promise<unknown>,
): Promise<RowOf<T>> {
  requirePermission(ctx, `${entity}.create`);
  return inTx(ctx, async (tx) => {
    await check(tx);
    const now = tx.now();
    const all = { ...values, organizationId: tx.orgId, createdBy: tx.userId || null, createdAt: now, updatedAt: now };
    const [row] = await tx.db.insert(concrete(table)).values(all as unknown as typeof locations.$inferInsert).returning();
    await after(tx, row as unknown as RowOf<T>);
    await recordActivity(tx, { subjectType: entity, subjectId: row!.id, verb: 'created' });
    return row as unknown as RowOf<T>;
  });
}

/** For records changed through another one, such as a vendor added to a location: anyone editing them must load them again. */
export async function touchRecords(ctx: Ctx, entity: Entity, table: RecordTable, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const t = concrete(table);
  const live = await ctx.db
    .update(t)
    .set({ version: sql`${t.version} + 1`, updatedAt: ctx.now() })
    .where(and(eq(t.organizationId, ctx.orgId), isNull(t.deletedAt), inArray(t.id, ids)))
    .returning({ id: t.id });
  for (const { id } of live) await recordActivity(ctx, { subjectType: entity, subjectId: id, verb: 'links_changed' });
}

/** `extra` checks the new values, saves links and files, and returns their changes for the activity log. */
export function updateRecord<T extends RecordTable>(
  ctx: Ctx,
  entity: Entity,
  table: T,
  id: string,
  version: number | null,
  patch: Partial<T['$inferSelect']>,
  extra: (tx: Ctx, before: RowOf<T>) => Promise<Changes>,
): Promise<RowOf<T>> {
  return inTx(ctx, async (tx) => {
    const before = await findRecord(tx, table, id, true);
    requireOwnOrAny(tx, entity, 'edit', before.createdBy);
    if (version !== null && before.version !== version) throw stale();
    const hadAccess = entity === 'workorder' ? await workOrderAudience(tx, id) : [];
    const changes = { ...diff<object>(before, patch), ...(await extra(tx, before)) };
    if (Object.keys(changes).length === 0) return before;
    const [row] = await tx.db
      .update(concrete(table))
      .set({ ...(patch as object), version: before.version + 1, updatedAt: tx.now() })
      .where(eq(table.id, id))
      .returning();
    await recordActivity(tx, { subjectType: entity, subjectId: id, verb: 'updated', changes, alsoTell: hadAccess });
    return row as unknown as RowOf<T>;
  });
}

export function deleteRecord<T extends RecordTable>(
  ctx: Ctx,
  entity: Entity,
  table: T,
  id: string,
  before?: (tx: Ctx, row: RowOf<T>) => Promise<void>,
): Promise<void> {
  return inTx(ctx, async (tx) => {
    const row = await findRecord(tx, table, id, true);
    requireOwnOrAny(tx, entity, 'delete', row.createdBy);
    await before?.(tx, row);
    await tx.db.update(concrete(table)).set({ deletedAt: tx.now(), version: row.version + 1 }).where(eq(table.id, id));
    await recordActivity(tx, { subjectType: entity, subjectId: id, verb: 'deleted' });
  });
}

/** Names for showing on other records, including deleted ones. */
export async function recordRefs(ctx: Ctx, table: RecordTable, ids: (string | null)[]): Promise<Map<string, RecordRef>> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  if (!wanted.length) return new Map();
  const t = concrete(table);
  const rows = await ctx.db.select({ id: t.id, name: t.name, deletedAt: t.deletedAt }).from(t).where(and(eq(t.organizationId, ctx.orgId), inArray(t.id, wanted)));
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, deleted: r.deletedAt !== null }]));
}

/** Refuses records that are deleted or belong to someone else, unless they were already linked. */
export async function requireRecords(ctx: Ctx, table: RecordTable, field: string, ids: string[], already: string[] = []): Promise<void> {
  const added = [...new Set(ids.filter((id) => !already.includes(id)))];
  if (!added.length) return;
  const t = concrete(table);
  const found = await ctx.db.$count(t, and(eq(t.organizationId, ctx.orgId), isNull(t.deletedAt), inArray(t.id, added)));
  if (found !== added.length) throw invalid(field, 'This is no longer available. Choose another from the list.');
}

/** Checks a single reference and describes its change by name. `id` undefined means it is not being changed. */
export async function changeReference(
  ctx: Ctx,
  table: RecordTable,
  field: string,
  from: string | null,
  id: string | null | undefined,
): Promise<Changes> {
  if (id === undefined || id === from) return {};
  if (id) await requireRecords(ctx, table, field, [id]);
  const names = await recordRefs(ctx, table, [from, id]);
  return { [field]: { from: from ? (names.get(from)?.name ?? null) : null, to: id ? (names.get(id)?.name ?? null) : null } };
}
