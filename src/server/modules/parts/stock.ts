import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { adjustStock, MoveReason, restock, StockMove, transferStock } from '../../../shared/contracts/part';
import type { Page } from '../../../shared/filters';
import { minus, needsRestock } from '../../../shared/stock';
import { recordActivity } from '../../core/activity';
import { tellWebhooks } from '../../core/webhooks';
import { type Ctx, inTx, scoped } from '../../core/context';
import { findRecord, recordRefs, requireRecords } from '../../core/crud';
import type { ListParams } from '../../core/listing';
import { personRefs } from '../../core/people';
import { can, requireOwnOrAny, requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { locations } from '../../db/schema/locations';
import { parts, partStock, stockMoves } from '../../db/schema/parts';
import { purchaseOrders } from '../../db/schema/purchaseorders';
import { workorders } from '../../db/schema/workorders';
import { tellLowStock } from '../notifications/about';

interface Move {
  partId: string;
  locationId: string;
  /** Below zero when it leaves. */
  change: number;
  reason: MoveReason;
  note?: string;
  workorderId?: string;
  purchaseOrderId?: string;
}

/**
 * The only way a quantity changes: together with a line in the history. Call inside `inTx`, with a location that was checked.
 * More can leave than there was on record, because what people did with their hands has happened.
 */
export async function moveStock(tx: Ctx, { partId, locationId, change, reason, note = '', workorderId, purchaseOrderId }: Move): Promise<{ after: number }> {
  const place = { organizationId: tx.orgId, partId, locationId };
  const [row] = await tx.db
    .insert(partStock)
    .values({ ...place, quantity: change, position: 1000 })
    .onConflictDoUpdate({ target: [partStock.partId, partStock.locationId], set: { quantity: sql`${partStock.quantity} + ${change}::numeric` } })
    .returning({ after: partStock.quantity, minimum: partStock.minimum });
  await tx.db.insert(stockMoves).values({ ...place, change, after: row!.after, reason, note, workorderId: workorderId ?? null, purchaseOrderId: purchaseOrderId ?? null, by: tx.userId || null, at: tx.now() });
  await recordActivity(tx, { subjectType: 'part', subjectId: partId, verb: 'stock_changed' });
  const { after, minimum } = row!;
  // Told when it gets there, and not again until there were more.
  if (needsRestock({ quantity: after, minimum }) && !needsRestock({ quantity: minus(after, change), minimum })) {
    await tellWebhooks(tx, { event: 'part.low_stock', subject: { type: 'part', id: partId }, changes: { quantity: { from: minus(after, change), to: after } } });
    const [part] = await tx.db.select().from(parts).where(and(scoped(tx, parts), eq(parts.id, partId)));
    const at = (await recordRefs(tx, locations, [locationId])).get(locationId)!;
    if (part) await tellLowStock(tx, part, `${after} left at ${at.name}`);
  }
  return { after };
}

export const quantityAt = async (ctx: Ctx, partId: string, locationId: string): Promise<number | null> =>
  (await ctx.db.select({ q: partStock.quantity }).from(partStock).where(and(eq(partStock.organizationId, ctx.orgId), eq(partStock.partId, partId), eq(partStock.locationId, locationId))))[0]?.q ?? null;

/** Does not touch the version: someone editing the part's details should not be interrupted by it. */
const change = (ctx: Ctx, id: string, run: (tx: Ctx) => Promise<unknown>): Promise<void> =>
  inTx(ctx, async (tx) => {
    const part = await findRecord(tx, parts, id, true);
    requireOwnOrAny(tx, 'part', 'edit', part.createdBy);
    await run(tx);
  });

/** Places that already hold this part are fine, also when the location was deleted since. */
export async function requirePlace(tx: Ctx, partId: string, field: string, locationId: string): Promise<void> {
  if ((await quantityAt(tx, partId, locationId)) === null) await requireRecords(tx, locations, field, [locationId]);
}

export const adjust = (ctx: Ctx, id: string, { locationId, quantity, note }: z.output<typeof adjustStock>) =>
  change(ctx, id, async (tx) => {
    await requirePlace(tx, id, 'locationId', locationId);
    const by = minus(quantity, (await quantityAt(tx, id, locationId)) ?? 0);
    if (by) await moveStock(tx, { partId: id, locationId, change: by, reason: 'adjusted', note });
  });

export const addStock = (ctx: Ctx, id: string, { locationId, quantity, note }: z.output<typeof restock>) =>
  change(ctx, id, async (tx) => {
    await requirePlace(tx, id, 'locationId', locationId);
    await moveStock(tx, { partId: id, locationId, change: quantity, reason: 'received', note });
  });

export const transfer = (ctx: Ctx, id: string, { fromId, toId, quantity, note }: z.output<typeof transferStock>) =>
  change(ctx, id, async (tx) => {
    const there = (await quantityAt(tx, id, fromId)) ?? 0;
    if (there < quantity) throw invalid('quantity', there > 0 ? `Only ${there} are there.` : 'There are none there.');
    await requirePlace(tx, id, 'toId', toId);
    await moveStock(tx, { partId: id, locationId: fromId, change: -quantity, reason: 'transferred', note });
    await moveStock(tx, { partId: id, locationId: toId, change: quantity, reason: 'transferred', note });
  });

export async function listMoves(ctx: Ctx, id: string, { limit, offset }: Pick<ListParams, 'limit' | 'offset'>): Promise<Page<StockMove>> {
  requirePermission(ctx, 'part.view');
  await findRecord(ctx, parts, id);
  const where = and(scoped(ctx, stockMoves), eq(stockMoves.partId, id));
  const rows = await ctx.db.select().from(stockMoves).where(where).orderBy(desc(stockMoves.id)).limit(limit).offset(offset);
  const places = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const people = await personRefs(ctx, rows.map((r) => r.by));
  const usedFor = rows.flatMap((r) => r.workorderId ?? []);
  const orders = usedFor.length && can(ctx, 'workorder.view') ? await ctx.db.select({ id: workorders.id, number: workorders.number }).from(workorders).where(and(scoped(ctx, workorders), inArray(workorders.id, usedFor))) : [];
  const cameWith = rows.flatMap((r) => r.purchaseOrderId ?? []);
  const purchases = cameWith.length ? await ctx.db.select({ id: purchaseOrders.id, number: purchaseOrders.number }).from(purchaseOrders).where(and(scoped(ctx, purchaseOrders), inArray(purchaseOrders.id, cameWith))) : [];
  return {
    items: rows.map(({ id: moveId, change: by, after, reason, note, at, ...r }) => ({ id: String(moveId), location: places.get(r.locationId)!, change: by, after, reason, note, at, workOrder: orders.find((w) => w.id === r.workorderId) ?? null, purchaseOrder: purchases.find((p) => p.id === r.purchaseOrderId) ?? null, by: people.get(r.by ?? '') ?? null })),
    total: await ctx.db.$count(stockMoves, where),
  };
}

/** Before locations are deleted: nothing may be lost from sight with them, and empty places go too. */
export async function leaveLocations(tx: Ctx, locationIds: string[]): Promise<void> {
  const here = and(eq(partStock.organizationId, tx.orgId), inArray(partStock.locationId, locationIds));
  const held = await tx.db
    .select({ name: parts.name })
    .from(partStock)
    .innerJoin(parts, and(eq(parts.id, partStock.partId), isNull(parts.deletedAt)))
    .where(and(here, ne(partStock.quantity, 0)))
    .orderBy(parts.name)
    .limit(4);
  if (held.length) throw invalid('parts', `Parts are kept here: ${held.slice(0, 3).map((p) => p.name).join(', ')}${held.length > 3 ? ' and others' : ''}. Move them to another location first.`);
  await tx.db.delete(partStock).where(here);
}
