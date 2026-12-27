import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createPurchaseOrder, OrderLine, PurchaseOrder, Receipt, receiveItems, updatePurchaseOrder } from '../../../shared/contracts/purchaseorder';
import type { Page } from '../../../shared/filters';
import { costOf } from '../../../shared/money';
import { allowedMoves, ANYONE, ORDER_STATUSES, orderTotal, type OrderStatus } from '../../../shared/purchasing';
import { minus, sumOf } from '../../../shared/stock';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, requireRecords, updateRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { linkFilter, listQuery, textFilter, uuidFilter, yesOrNo, type ListParams, type ListSpec } from '../../core/listing';
import { nextNumber } from '../../core/numbers';
import { personRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { diff, invalid, stale } from '../../core/records';
import type { Changes } from '../../db/schema/activity';
import { locations } from '../../db/schema/locations';
import { memberships } from '../../db/schema/org';
import { parts } from '../../db/schema/parts';
import { purchaseOrderCounters, purchaseOrderLines, purchaseOrders, purchaseReceiptLines, purchaseReceipts } from '../../db/schema/purchaseorders';
import { vendors } from '../../db/schema/vendors';
import { filesOf, linkFiles } from '../files/service';
import { notify } from '../notifications/notify';
import { moveStock, requirePlace } from '../parts/stock';
import { aboutOrder, askApproval } from './approval';

type Row = typeof purchaseOrders.$inferSelect;
type Line = typeof purchaseOrderLines.$inferSelect;
type Input = Omit<z.output<typeof updatePurchaseOrder>, 'version'>;

/** Sent to this person by name, or to Administrators when nobody named is still here. */
const waitsFor = (ctx: Ctx) => {
  const namedMe = sql`${ctx.userId}::uuid = any(${purchaseOrders.approverIds})`;
  const nobodyNamed = sql`not exists (select 1 from ${memberships} where ${memberships.organizationId} = ${purchaseOrders.organizationId} and ${memberships.status} = 'active' and ${memberships.userId} = any(${purchaseOrders.approverIds}))`;
  return sql`(${purchaseOrders.status} in ('requested', 'pending') and (${namedMe}${can(ctx, 'purchaseorder.approve') ? sql` or ${nobodyNamed}` : sql``}))`;
};

const lineText = sql`(select string_agg(concat_ws(' ', ${purchaseOrderLines.description}, ${parts.name}), ' ') from ${purchaseOrderLines} left join ${parts} on ${parts.id} = ${purchaseOrderLines.partId} where ${purchaseOrderLines.orderId} = ${purchaseOrders.id})`;
const spec: ListSpec<typeof purchaseOrders> = {
  table: purchaseOrders,
  searchable: [purchaseOrders.title, purchaseOrders.notes, sql`('#' || ${purchaseOrders.number})`, lineText],
  filters: {
    status: textFilter(purchaseOrders.status, ORDER_STATUSES),
    vendor: uuidFilter(purchaseOrders.vendorId),
    part: linkFilter((ids) => sql`exists (select 1 from ${purchaseOrderLines} where ${purchaseOrderLines.orderId} = ${purchaseOrders.id} and ${ids ? inArray(purchaseOrderLines.partId, ids) : sql`${purchaseOrderLines.partId} is not null`})`),
    creator: uuidFilter(purchaseOrders.createdBy),
    waitsForMe: yesOrNo(waitsFor),
  },
  // Not by amount: the order alone would tell those who may not see them.
  sorts: { number: purchaseOrders.number, title: purchaseOrders.title, dueDate: purchaseOrders.dueDate, createdAt: purchaseOrders.createdAt, updatedAt: purchaseOrders.updatedAt },
  defaultSort: 'number:desc',
};

const linesOf = (ctx: Ctx, ids: string[]): Promise<Line[]> =>
  ctx.db.select().from(purchaseOrderLines).where(and(eq(purchaseOrderLines.organizationId, ctx.orgId), inArray(purchaseOrderLines.orderId, ids))).orderBy(asc(purchaseOrderLines.position));

const isApprover = (ctx: Ctx, r: Row) => r.approverIds.includes(ctx.userId);
/** Nobody can approve an amount they do not see. */
const seesMoney = (ctx: Ctx, r: Row) => can(ctx, 'cost.view') || can(ctx, 'purchaseorder.approve') || isApprover(ctx, r);

const whoIs = (ctx: Ctx, r: Row) => ({
  isApprover: isApprover(ctx, r),
  isAdmin: can(ctx, 'purchaseorder.approve'),
  mayEdit: can(ctx, 'purchaseorder.edit_any') || (r.createdBy === ctx.userId && can(ctx, 'purchaseorder.edit_own')),
});

async function present(ctx: Ctx, rows: Row[]): Promise<PurchaseOrder[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const lines = await linesOf(ctx, ids);
  const receipts = await ctx.db.select().from(purchaseReceipts).where(and(eq(purchaseReceipts.organizationId, ctx.orgId), inArray(purchaseReceipts.orderId, ids))).orderBy(asc(purchaseReceipts.seq));
  const came = receipts.length ? await ctx.db.select().from(purchaseReceiptLines).where(inArray(purchaseReceiptLines.receiptId, receipts.map((r) => r.id))).orderBy(asc(purchaseReceiptLines.position)) : [];
  const partsById = await recordRefs(ctx, parts, lines.map((l) => l.partId));
  const places = await recordRefs(ctx, locations, came.map((c) => c.locationId));
  const shops = await recordRefs(ctx, vendors, rows.map((r) => r.vendorId));
  const files = await filesOf(ctx, 'purchaseorder', ids);
  const people = await personRefs(ctx, [...rows.flatMap((r) => [r.createdBy, r.decidedBy, ...r.approverIds]), ...receipts.map((r) => r.by)]);
  return rows.map((r) => {
    const money = <T>(amount: T) => (seesMoney(ctx, r) ? amount : null);
    const own = lines.filter((l) => l.orderId === r.id);
    const total = orderTotal({ ...r, lines: own });
    const asLine = (l: Line): OrderLine => ({
      id: l.id,
      part: partsById.get(l.partId ?? '') ?? null,
      description: l.description,
      quantity: l.quantity,
      received: l.received,
      unitCostCents: money(l.unitCostCents),
      costCents: l.unitCostCents === null ? null : money(costOf(l.quantity, l.unitCostCents)),
    });
    const asReceipt = (x: (typeof receipts)[number]): Receipt => ({
      id: x.id,
      by: people.get(x.by ?? '') ?? null,
      at: x.at,
      lines: came.filter((c) => c.receiptId === x.id).map((c) => {
        const line = own.find((l) => l.id === c.lineId)!;
        return { name: partsById.get(line.partId ?? '')?.name ?? line.description, quantity: c.quantity, location: places.get(c.locationId ?? '') ?? null, unitCostCents: money(c.unitCostCents) };
      }),
    });
    return {
      id: r.id,
      number: r.number,
      title: r.title,
      status: r.status,
      vendor: shops.get(r.vendorId ?? '') ?? null,
      lines: own.map(asLine),
      taxCents: money(r.taxCents),
      extras: r.extras.map((e) => ({ description: e.description, amountCents: money(e.amountCents) })),
      totalCents: money(total.totalCents),
      priced: total.priced,
      dueDate: r.dueDate,
      notes: r.notes,
      shipTo: r.shipTo,
      billTo: r.billTo,
      files: files.get(r.id)!.files,
      approvers: r.approverIds.flatMap((id) => people.get(id) ?? []).filter((p) => p.active),
      decidedBy: people.get(r.decidedBy ?? '') ?? null,
      decidedAt: r.decidedAt,
      rejectReason: r.rejectReason,
      receipts: receipts.filter((x) => x.orderId === r.id).map(asReceipt),
      moves: allowedMoves(r.status, { received: own.some((l) => l.received > 0), ...whoIs(ctx, r) }),
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, purchaseOrders, id)]))[0]!;

/** Only what `scoped` lets this person see, so those a rule named find the orders sent to them. */
export async function listOrders(ctx: Ctx, params: ListParams): Promise<Page<PurchaseOrder>> {
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}
export const getOrder = fresh;

/** Those who cannot see an amount would overwrite it without knowing. */
function checkMoney(ctx: Ctx, { lines, taxCents, extras }: Input): void {
  if (taxCents !== undefined || extras !== undefined || lines?.some((l) => l.unitCostCents !== undefined)) requirePermission(ctx, 'cost.view');
}

const underway = () => new AppError('invalid', 'Items have come in, so what was ordered can no longer be changed.');

const inWords = async (ctx: Ctx, lines: Line[]) => {
  const names = await recordRefs(ctx, parts, lines.map((l) => l.partId));
  return lines.map((l) => `${l.quantity} × ${[names.get(l.partId ?? '')?.name, l.description].filter(Boolean).join(', ')}`);
};

/** Keeps the lines that are named by id, with what is not said about them, and replaces the rest. */
async function saveLines(tx: Ctx, orderId: string, input: Input['lines']): Promise<Changes> {
  if (!input) return {};
  const before = await linesOf(tx, [orderId]);
  const kept = input.flatMap((l) => l.id ?? []);
  if (new Set(kept).size !== kept.length || kept.some((id) => !before.some((l) => l.id === id))) throw invalid('lines', 'An item is no longer on this order. Load the latest version and try again.');
  if (before.some((l) => l.received > 0 && !kept.includes(l.id))) throw underway();
  const partIds = input.flatMap((l) => l.partId ?? []);
  await requireRecords(tx, parts, 'lines', partIds, before.flatMap((l) => l.partId ?? []));
  const costs = partIds.length ? await tx.db.select({ id: parts.id, cents: parts.unitCostCents }).from(parts).where(and(eq(parts.organizationId, tx.orgId), inArray(parts.id, partIds))) : [];
  await tx.db.delete(purchaseOrderLines).where(and(eq(purchaseOrderLines.orderId, orderId), kept.length ? notInArray(purchaseOrderLines.id, kept) : undefined));
  for (const [position, { id, partId, description, quantity, unitCostCents }] of input.entries()) {
    const was = before.find((l) => l.id === id);
    const usual = was && was.partId === partId ? was.unitCostCents : (costs.find((c) => c.id === partId)?.cents ?? null);
    const values = { partId, description, quantity, unitCostCents: unitCostCents === undefined ? usual : unitCostCents, position };
    if (was) await tx.db.update(purchaseOrderLines).set(values).where(eq(purchaseOrderLines.id, was.id));
    else await tx.db.insert(purchaseOrderLines).values({ ...values, organizationId: tx.orgId, orderId });
  }
  const after = await linesOf(tx, [orderId]);
  const plain = (list: Line[]) => JSON.stringify(list.map((l) => [l.partId, l.description, l.quantity, l.unitCostCents]));
  return plain(before) === plain(after) ? {} : { lines: { from: await inWords(tx, before), to: await inWords(tx, after) } };
}

const columns = ({ lines, files, ...rest }: Input) => rest;

export async function addOrder(ctx: Ctx, input: z.output<typeof createPurchaseOrder>): Promise<PurchaseOrder> {
  requirePermission(ctx, 'purchaseorder.create');
  checkMoney(ctx, input);
  const row = await inTx(ctx, async (tx) =>
    createRecord(
      tx,
      'purchaseorder',
      purchaseOrders,
      { ...columns(input), title: input.title, status: 'requested', number: await nextNumber(tx, purchaseOrderCounters) },
      (inner) => changeReference(inner, vendors, 'vendorId', null, input.vendorId),
      async (inner, made) => {
        await saveLines(inner, made.id, input.lines);
        await linkFiles(inner, 'purchaseorder', made.id, { files: input.files });
        await askApproval(inner, made, true);
      },
    ));
  return fresh(ctx, row.id);
}

const NAMES: Record<OrderStatus, string> = { requested: 'requested', pending: 'pending', approved: 'approved', rejected: 'rejected', partially_fulfilled: 'partially fulfilled', fulfilled: 'fulfilled', complete: 'complete', cancelled: 'cancelled' };
const closed = (r: Row, what: string) => new AppError('invalid', `This order is ${NAMES[r.status]}, so ${what}.`);

export async function changeOrder(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updatePurchaseOrder>): Promise<PurchaseOrder> {
  checkMoney(ctx, input);
  await updateRecord(ctx, 'purchaseorder', purchaseOrders, id, version, columns(input), async (tx, before) => {
    if (before.status === 'complete' || before.status === 'cancelled') throw closed(before, 'it can no longer be changed');
    const changes = {
      ...(await changeReference(tx, vendors, 'vendorId', before.vendorId, input.vendorId)),
      ...(await saveLines(tx, id, input.lines)),
      ...(await linkFiles(tx, 'purchaseorder', id, { files: input.files })),
    };
    // What was approved: from whom, what and for how much.
    const agreed = 'vendorId' in changes || 'lines' in changes || Object.keys(diff<object>({ taxCents: before.taxCents, extras: before.extras }, { taxCents: input.taxCents, extras: input.extras })).length > 0;
    if (agreed && (before.status === 'partially_fulfilled' || before.status === 'fulfilled')) throw underway();
    const asksAgain = before.status === 'rejected' || agreed;
    if (!asksAgain) return changes;
    const order = { ...before, taxCents: input.taxCents ?? before.taxCents, extras: input.extras ?? before.extras, title: input.title ?? before.title };
    await askApproval(tx, order, false);
    const waited = before.status === 'requested' || before.status === 'pending';
    return waited ? changes : { ...changes, status: { from: before.status, to: 'pending' } };
  });
  return fresh(ctx, id);
}

/** Finds it and checks that it can go there at all (422), and that this person may take it there (403). */
async function moving(tx: Ctx, id: string, to: OrderStatus, refusal: string): Promise<{ row: Row; lines: Line[] }> {
  const row = await findRecord(tx, purchaseOrders, id, true);
  const lines = await linesOf(tx, [id]);
  const received = lines.some((l) => l.received > 0);
  if (!allowedMoves(row.status, { received, ...whoIs(tx, row) }).includes(to)) {
    if (allowedMoves(row.status, { received, ...ANYONE }).includes(to)) throw new AppError('forbidden', 'You do not have permission to do this.');
    throw closed(row, refusal);
  }
  return { row, lines };
}

async function move(tx: Ctx, row: Row, status: OrderStatus, values: Partial<Row> = {}, changes: Changes = {}): Promise<void> {
  await tx.db.update(purchaseOrders).set({ ...values, status, version: row.version + 1, updatedAt: tx.now() }).where(eq(purchaseOrders.id, row.id));
  await recordActivity(tx, { subjectType: 'purchaseorder', subjectId: row.id, verb: status, changes });
}

async function decide(ctx: Ctx, id: string, version: number, to: 'approved' | 'rejected', reason: string | null): Promise<PurchaseOrder> {
  await inTx(ctx, async (tx) => {
    const { row } = await moving(tx, id, to, 'there is nothing to decide');
    // The amounts may have changed since they were looked at.
    if (row.version !== version) throw stale();
    await move(tx, row, to, { decidedBy: tx.userId, decidedAt: tx.now(), rejectReason: reason }, reason ? { reason: { from: null, to: reason } } : {});
    if (row.createdBy) await notify(tx, `order_${to}`, { ...aboutOrder(row), detail: reason ?? '' }, [row.createdBy]);
  });
  return fresh(ctx, id);
}
export const approveOrder = (ctx: Ctx, id: string, version: number) => decide(ctx, id, version, 'approved', null);
export const rejectOrder = (ctx: Ctx, id: string, version: number, reason: string) => decide(ctx, id, version, 'rejected', reason);

async function close(ctx: Ctx, id: string, to: 'cancelled' | 'complete', refusal: string): Promise<PurchaseOrder> {
  await inTx(ctx, async (tx) => move(tx, (await moving(tx, id, to, refusal)).row, to));
  return fresh(ctx, id);
}
export const cancelOrder = (ctx: Ctx, id: string) => close(ctx, id, 'cancelled', 'it can no longer be cancelled');
export const completeOrder = (ctx: Ctx, id: string) => close(ctx, id, 'complete', 'it cannot be completed');

/** Someone who corrects a delivery that did arrive the first time has to hear that the correction did not. */
async function requireSame(tx: Ctx, receiptId: string, input: z.output<typeof receiveItems>['lines']): Promise<void> {
  const saved = await tx.db.select().from(purchaseReceiptLines).where(eq(purchaseReceiptLines.receiptId, receiptId)).orderBy(asc(purchaseReceiptLines.position));
  const same = saved.length === input.length && saved.every((s, n) => {
    const l = input[n]!;
    // No place is kept for what has no stock, and the cost of the order is used when none is sent.
    return s.lineId === l.id && s.quantity === l.quantity && (s.locationId === null || s.locationId === l.locationId) && (l.unitCostCents === undefined || l.unitCostCents === s.unitCostCents);
  });
  if (!same) throw new AppError('invalid', 'This delivery was already saved as you first sent it. Close this window to see what was received.');
}

export async function receiveOrder(ctx: Ctx, id: string, { lines: input, key }: z.output<typeof receiveItems>): Promise<PurchaseOrder> {
  if (input.some((l) => l.unitCostCents !== undefined)) requirePermission(ctx, 'cost.view');
  await inTx(ctx, async (tx) => {
    const order = await findRecord(tx, purchaseOrders, id, true);
    // The same delivery sent again, such as after the connection was lost.
    const [sent] = await tx.db.select({ id: purchaseReceipts.id }).from(purchaseReceipts).where(and(eq(purchaseReceipts.orderId, order.id), eq(purchaseReceipts.key, key)));
    if (sent) return requireSame(tx, sent.id, input);
    const { row, lines } = await moving(tx, id, 'fulfilled', 'nothing can be received');
    const [receipt] = await tx.db.insert(purchaseReceipts).values({ organizationId: tx.orgId, orderId: id, key, by: tx.userId, at: tx.now() }).returning();
    const names = await recordRefs(tx, parts, lines.map((l) => l.partId));
    for (const [position, { id: lineId, quantity, locationId, unitCostCents }] of input.entries()) {
      const at = (field: string) => `lines.${position}.${field}`;
      const line = lines.find((l) => l.id === lineId);
      if (!line) throw invalid(at('id'), 'This item is no longer on the order.');
      const open = minus(line.quantity, line.received);
      if (quantity > open) throw invalid(at('quantity'), open > 0 ? `Only ${open} are still to come.` : 'All of these have come in.');
      line.received = sumOf([line.received, quantity]);
      const cost = unitCostCents ?? line.unitCostCents;
      // A part that was deleted since still arrives, but has no stock to go to.
      const { partId } = line;
      const stocked = partId !== null && !names.get(partId)!.deleted;
      if (stocked) {
        if (!locationId) throw invalid(at('locationId'), 'Choose a location.');
        await requirePlace(tx, partId, at('locationId'), locationId);
        await moveStock(tx, { partId, locationId, change: quantity, reason: 'received', purchaseOrderId: id });
        if (cost !== null) await setPartCost(tx, partId, cost);
      }
      await tx.db.update(purchaseOrderLines).set({ received: line.received }).where(eq(purchaseOrderLines.id, lineId));
      await tx.db.insert(purchaseReceiptLines).values({ receiptId: receipt!.id, position, organizationId: tx.orgId, lineId, quantity, locationId: stocked ? locationId : null, unitCostCents: cost });
    }
    await move(tx, row, lines.every((l) => l.received >= l.quantity) ? 'fulfilled' : 'partially_fulfilled');
  });
  return fresh(ctx, id);
}

/** Counts as a change of the part, so that someone with its form open does not put the old cost back. */
async function setPartCost(tx: Ctx, partId: string, unitCostCents: number): Promise<void> {
  const part = await findRecord(tx, parts, partId, true);
  if (part.unitCostCents === unitCostCents) return;
  await tx.db.update(parts).set({ unitCostCents, version: part.version + 1, updatedAt: tx.now() }).where(eq(parts.id, partId));
  await recordActivity(tx, { subjectType: 'part', subjectId: partId, verb: 'updated', changes: diff<object>({ unitCostCents: part.unitCostCents }, { unitCostCents }) });
}

export const removeOrder = (ctx: Ctx, id: string): Promise<void> =>
  deleteRecord(ctx, 'purchaseorder', purchaseOrders, id, async (tx) => {
    if ((await linesOf(tx, [id])).some((l) => l.received > 0)) throw new AppError('invalid', 'Items have come in, so this order is kept.');
  });
