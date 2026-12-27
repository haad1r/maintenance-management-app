import { and, asc, eq, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import type { addOtherCost, addPartUse, addTime, changeOtherCost, changePartUse, changeTime, UsedPart, WorkOrderCosts } from '../../../shared/contracts/cost';
import { costOf, labourOf } from '../../../shared/money';
import { minus } from '../../../shared/stock';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { findRecord, recordRefs, requireRecords } from '../../core/crud';
import { AppError } from '../../core/errors';
import { personRefs, requireActivePeople } from '../../core/people';
import { can, requireOwnOrAny, requirePermission } from '../../core/permissions';
import { invalid, notFound } from '../../core/records';
import { workOrderAudience } from '../../core/visibility';
import type { Changes } from '../../db/schema/activity';
import { otherCosts, partUses, timeEntries } from '../../db/schema/costs';
import { locations } from '../../db/schema/locations';
import { memberships } from '../../db/schema/org';
import { parts } from '../../db/schema/parts';
import { vendors } from '../../db/schema/vendors';
import { workorders } from '../../db/schema/workorders';
import { moveStock, quantityAt, requirePlace } from '../parts/stock';
import { wallClock } from './dates';

type WorkOrder = typeof workorders.$inferSelect;
type Entries = typeof timeEntries | typeof partUses | typeof otherCosts;
type Time = typeof timeEntries.$inferSelect;
type Use = typeof partUses.$inferSelect;

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const on = (ctx: Ctx, table: Entries, workorderId: string) => and(scoped(ctx, table), eq(table.workorderId, workorderId));

export async function readCosts(ctx: Ctx, workorderId: string): Promise<WorkOrderCosts> {
  requirePermission(ctx, 'workorder.view');
  await findRecord(ctx, workorders, workorderId);
  const time = await ctx.db.select().from(timeEntries).where(on(ctx, timeEntries, workorderId)).orderBy(asc(timeEntries.workedOn), asc(timeEntries.seq));
  const used = await ctx.db.select().from(partUses).where(on(ctx, partUses, workorderId)).orderBy(asc(partUses.seq));
  const other = await ctx.db.select().from(otherCosts).where(on(ctx, otherCosts, workorderId)).orderBy(asc(otherCosts.seq));
  const people = await personRefs(ctx, [...time.map((r) => r.userId), ...used.map((r) => r.createdBy), ...other.map((r) => r.createdBy)]);
  const names = await recordRefs(ctx, parts, used.map((r) => r.partId));
  const places = await recordRefs(ctx, locations, used.map((r) => r.locationId));
  const shops = await recordRefs(ctx, vendors, other.map((r) => r.vendorId));
  const money = <T>(amount: T) => (can(ctx, 'cost.view') ? amount : null);
  const labour = (r: Time) => labourOf(r.minutes ?? 0, r.rateCents);
  const worth = (r: Use) => costOf(r.quantity, r.unitCostCents);
  const [labourCents, partsCents, otherCents] = [sum(time.map(labour)), sum(used.map(worth)), sum(other.map((r) => r.amountCents))];
  return {
    time: time.map((r) => ({
      id: r.id,
      person: people.get(r.userId) ?? null,
      type: r.type,
      workedOn: r.workedOn,
      minutes: r.minutes,
      running: r.minutes === null,
      startedAt: r.startedAt,
      rateCents: money(r.rateCents),
      costCents: money(labour(r)),
      note: r.note,
    })),
    parts: used.map((r) => ({
      id: r.id,
      part: names.get(r.partId)!,
      location: places.get(r.locationId)!,
      quantity: r.quantity,
      unitCostCents: money(r.unitCostCents),
      costCents: money(worth(r)),
      by: people.get(r.createdBy ?? '') ?? null,
    })),
    other: other.map((r) => ({ id: r.id, description: r.description, amountCents: money(r.amountCents), vendor: shops.get(r.vendorId ?? '') ?? null, by: people.get(r.createdBy ?? '') ?? null })),
    totals: { minutes: sum(time.map((r) => r.minutes ?? 0)), labourCents: money(labourCents), partsCents: money(partsCents), otherCents: money(otherCents), totalCents: money(labourCents + partsCents + otherCents) },
  };
}

/** Finished work can still be written down. Does not touch the version, as with the status. */
function working<T>(ctx: Ctx, workorderId: string, run: (tx: Ctx, wo: WorkOrder) => Promise<T>): Promise<T> {
  requirePermission(ctx, 'workorder.change_status');
  return inTx(ctx, async (tx) => {
    const result = await run(tx, await findRecord(tx, workorders, workorderId, true));
    await tx.db.update(workorders).set({ updatedAt: tx.now() }).where(eq(workorders.id, workorderId));
    return result;
  });
}

/** Everyone looks after what they wrote down themselves; the rest is for those who may edit the work. */
const requireMine = (ctx: Ctx, wo: WorkOrder, whose: string | null) => void (whose !== ctx.userId && requireOwnOrAny(ctx, 'workorder', 'edit', wo.createdBy));

async function find<T extends Entries>(tx: Ctx, table: T, workorderId: string, id: string): Promise<T['$inferSelect']> {
  const [row] = await tx.db.select().from(table as typeof timeEntries).where(and(on(tx, table, workorderId), eq(table.id, id)));
  if (!row) throw notFound();
  return row as T['$inferSelect'];
}

/** What happened, without any amount: not everyone who reads the history may see costs. */
const tell = (tx: Ctx, wo: Pick<WorkOrder, 'id'>, verb: string, changes: Changes = {}) => recordActivity(tx, { subjectType: 'workorder', subjectId: wo.id, verb, changes });
const to = (value: unknown, from: unknown = null) => ({ from, to: value });

const entry = (tx: Ctx, wo: WorkOrder) => ({ organizationId: tx.orgId, workorderId: wo.id, createdBy: tx.userId, createdAt: tx.now() });
const drop = (tx: Ctx, table: Entries, id: string) => tx.db.update(table as typeof timeEntries).set({ deletedAt: tx.now() }).where(eq(table.id, id));

const personName = async (tx: Ctx, id: string) => (await personRefs(tx, [id])).get(id)?.name ?? null;

async function rateOf(tx: Ctx, userId: string): Promise<number | null> {
  const [row] = await tx.db.select({ rate: memberships.hourlyRateCents }).from(memberships).where(and(scoped(tx, memberships), eq(memberships.userId, userId)));
  return row?.rate ?? null;
}

export const logTime = (ctx: Ctx, workorderId: string, { userId = ctx.userId, rateCents, ...input }: z.output<typeof addTime>): Promise<{ id: string }> =>
  working(ctx, workorderId, async (tx, wo) => {
    requireMine(tx, wo, userId);
    if (rateCents !== undefined) requirePermission(tx, 'cost.view');
    await requireActivePeople(tx, 'userId', [userId]);
    const [row] = await tx.db
      .insert(timeEntries)
      .values({ ...entry(tx, wo), workedOn: wallClock(tx.now(), tx.timeZone).date, ...input, userId, rateCents: rateCents ?? (await rateOf(tx, userId)) })
      .returning({ id: timeEntries.id });
    await tell(tx, wo, 'time_added', { person: to(await personName(tx, userId)), minutes: to(input.minutes) });
    return row!;
  });

export const editTime = (ctx: Ctx, workorderId: string, id: string, input: z.output<typeof changeTime>): Promise<void> =>
  working(ctx, workorderId, async (tx, wo) => {
    const before = await find(tx, timeEntries, workorderId, id);
    requireMine(tx, wo, before.userId);
    if (input.rateCents !== undefined) requirePermission(tx, 'cost.view');
    if (before.minutes === null && input.minutes !== undefined) throw invalid('minutes', 'Stop the timer first.');
    const moved = input.userId !== undefined && input.userId !== before.userId;
    if (moved) {
      if (before.minutes === null) throw invalid('userId', 'Stop the timer first.');
      requireMine(tx, wo, input.userId!);
      await requireActivePeople(tx, 'userId', [input.userId!]);
    }
    // Another person has another rate. Otherwise it stays as it was then.
    await tx.db.update(timeEntries).set({ ...(moved ? { rateCents: await rateOf(tx, input.userId!) } : {}), ...input, id }).where(eq(timeEntries.id, id));
    const after = await find(tx, timeEntries, workorderId, id);
    await tell(tx, wo, 'time_changed', { person: to(await personName(tx, after.userId)), minutes: to(after.minutes, before.minutes) });
  });

export const removeTime = (ctx: Ctx, workorderId: string, id: string): Promise<void> =>
  working(ctx, workorderId, async (tx, wo) => {
    const before = await find(tx, timeEntries, workorderId, id);
    requireMine(tx, wo, before.userId);
    await drop(tx, timeEntries, id);
    await tell(tx, wo, 'time_removed', { person: to(await personName(tx, before.userId)), minutes: to(before.minutes) });
  });

const running = (tx: Ctx, workorderId: string) => and(on(tx, timeEntries, workorderId), isNull(timeEntries.minutes));

async function stop(tx: Ctx, timer: Time): Promise<void> {
  const now = tx.now();
  // Counted in real time, so a day with a clock change is right too. A server clock that was set back gives the least there is.
  const minutes = Math.max(1, Math.round((now.getTime() - timer.startedAt!.getTime()) / 60_000));
  await tx.db.update(timeEntries).set({ minutes, endedAt: now, rateCents: await rateOf(tx, timer.userId) }).where(eq(timeEntries.id, timer.id));
  await tell(tx, { id: timer.workorderId }, 'time_added', { person: to(await personName(tx, timer.userId)), minutes: to(minutes) });
}

/** Starting one that runs already changes nothing. */
export const startTimer = (ctx: Ctx, workorderId: string): Promise<void> =>
  working(ctx, workorderId, async (tx, wo) => {
    if (wo.status === 'done') throw new AppError('invalid', 'Reopen this work order to start a timer.');
    const now = tx.now();
    const made = await tx.db
      .insert(timeEntries)
      .values({ ...entry(tx, wo), userId: tx.userId, workedOn: wallClock(now, tx.timeZone).date, startedAt: now })
      .onConflictDoNothing()
      .returning({ id: timeEntries.id });
    if (made.length) await tell(tx, wo, 'timer_started');
  });

export const stopTimerOf = (ctx: Ctx, workorderId: string, userId = ctx.userId): Promise<void> =>
  working(ctx, workorderId, async (tx, wo) => {
    requireMine(tx, wo, userId);
    const [timer] = await tx.db.select().from(timeEntries).where(and(running(tx, workorderId), eq(timeEntries.userId, userId)));
    if (!timer) throw new AppError('invalid', 'This timer was stopped already.');
    await stop(tx, timer);
  });

/** When the work is finished or deleted. Call inside `inTx`. */
export async function stopTimers(tx: Ctx, workorderId: string): Promise<void> {
  for (const timer of await tx.db.select().from(timeEntries).where(running(tx, workorderId)).orderBy(asc(timeEntries.seq))) await stop(tx, timer);
}

/** Someone who can no longer open the work could not stop theirs either. Call inside `inTx`. */
export async function stopTimersOfOthers(tx: Ctx, workorderId: string): Promise<void> {
  const timers = await tx.db.select().from(timeEntries).where(running(tx, workorderId)).orderBy(asc(timeEntries.seq));
  if (!timers.length) return;
  const audience = await workOrderAudience(tx, workorderId);
  for (const timer of timers) if (!audience.includes(timer.userId)) await stop(tx, timer);
}

export const addPartsUsed = (ctx: Ctx, workorderId: string, { partId, locationId, quantity }: z.output<typeof addPartUse>): Promise<UsedPart> =>
  working(ctx, workorderId, async (tx, wo) => {
    requirePermission(tx, 'part.view');
    await requireRecords(tx, parts, 'partId', [partId]);
    await requirePlace(tx, partId, 'locationId', locationId);
    const part = await findRecord(tx, parts, partId);
    const [row] = await tx.db.insert(partUses).values({ ...entry(tx, wo), partId, locationId, quantity, unitCostCents: part.unitCostCents }).returning({ id: partUses.id });
    const { after } = await moveStock(tx, { partId, locationId, change: -quantity, reason: 'used', workorderId });
    await tell(tx, wo, 'part_used', { part: to(part.name), quantity: to(quantity) });
    return { id: row!.id, left: after };
  });

const partName = async (tx: Ctx, id: string) => (await recordRefs(tx, parts, [id])).get(id)?.name ?? null;

export const changePartsUsed = (ctx: Ctx, workorderId: string, id: string, input: z.output<typeof changePartUse>): Promise<UsedPart> =>
  working(ctx, workorderId, async (tx, wo) => {
    requirePermission(tx, 'part.view');
    const before = await find(tx, partUses, workorderId, id);
    requireMine(tx, wo, before.createdBy);
    const { partId } = before;
    const { locationId = before.locationId, quantity = before.quantity } = input;
    const move = (at: string, change: number) => moveStock(tx, { partId, locationId: at, change, reason: change < 0 ? 'used' : 'returned', workorderId });
    if (locationId !== before.locationId) {
      await requirePlace(tx, partId, 'locationId', locationId);
      await move(before.locationId, before.quantity);
      await move(locationId, -quantity);
    } else if (quantity !== before.quantity) {
      await move(locationId, minus(before.quantity, quantity));
    }
    if (locationId !== before.locationId || quantity !== before.quantity) {
      await tx.db.update(partUses).set({ locationId, quantity }).where(eq(partUses.id, id));
      await tell(tx, wo, 'part_use_changed', { part: to(await partName(tx, partId)), quantity: to(quantity, before.quantity) });
    }
    return { id, left: (await quantityAt(tx, partId, locationId)) ?? 0 };
  });

async function putBack(tx: Ctx, use: Use): Promise<void> {
  await drop(tx, partUses, use.id);
  await moveStock(tx, { partId: use.partId, locationId: use.locationId, change: use.quantity, reason: 'returned', workorderId: use.workorderId });
}

export const removePartsUsed = (ctx: Ctx, workorderId: string, id: string): Promise<void> =>
  working(ctx, workorderId, async (tx, wo) => {
    const before = await find(tx, partUses, workorderId, id);
    requireMine(tx, wo, before.createdBy);
    await putBack(tx, before);
    await tell(tx, wo, 'part_put_back', { part: to(await partName(tx, before.partId)), quantity: to(before.quantity) });
  });

/** When the work order is deleted. Each entry goes with it, so nothing comes back twice. */
export async function putAllBack(tx: Ctx, workorderId: string): Promise<void> {
  for (const use of await tx.db.select().from(partUses).where(on(tx, partUses, workorderId)).orderBy(asc(partUses.seq))) await putBack(tx, use);
}

export const addOther = (ctx: Ctx, workorderId: string, { vendorId = null, ...input }: z.output<typeof addOtherCost>): Promise<{ id: string }> =>
  working(ctx, workorderId, async (tx, wo) => {
    requirePermission(tx, 'cost.view');
    if (vendorId) await requireRecords(tx, vendors, 'vendorId', [vendorId]);
    const [row] = await tx.db.insert(otherCosts).values({ ...entry(tx, wo), ...input, vendorId }).returning({ id: otherCosts.id });
    await tell(tx, wo, 'other_cost_added', { description: to(input.description) });
    return row!;
  });

export const changeOther = (ctx: Ctx, workorderId: string, id: string, input: z.output<typeof changeOtherCost>): Promise<void> =>
  working(ctx, workorderId, async (tx, wo) => {
    requirePermission(tx, 'cost.view');
    const before = await find(tx, otherCosts, workorderId, id);
    requireMine(tx, wo, before.createdBy);
    if (input.vendorId) await requireRecords(tx, vendors, 'vendorId', [input.vendorId], before.vendorId ? [before.vendorId] : []);
    await tx.db.update(otherCosts).set({ ...input, id }).where(eq(otherCosts.id, id));
    await tell(tx, wo, 'other_cost_changed', { description: to(input.description ?? before.description, before.description) });
  });

export const removeOther = (ctx: Ctx, workorderId: string, id: string): Promise<void> =>
  working(ctx, workorderId, async (tx, wo) => {
    const before = await find(tx, otherCosts, workorderId, id);
    requireMine(tx, wo, before.createdBy);
    await drop(tx, otherCosts, id);
    await tell(tx, wo, 'other_cost_removed', { description: to(before.description) });
  });
