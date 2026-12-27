import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { calendarRange, FutureWorkOrder } from '../../../shared/contracts/workorder';
import { addDays, daysBetween, nextDate, nextDue } from '../../../shared/recurrence';
import { recordActivity } from '../../core/activity';
import type { Ctx } from '../../core/context';
import { listQuery, type ListParams } from '../../core/listing';
import { personRefs } from '../../core/people';
import { assets } from '../../db/schema/assets';
import { categories } from '../../db/schema/categories';
import { fileLinks } from '../../db/schema/files';
import { plannedParts } from '../../db/schema/costs';
import { recordLinks } from '../../db/schema/links';
import { customers } from '../../db/schema/customers';
import { locations } from '../../db/schema/locations';
import { parts } from '../../db/schema/parts';
import { teams } from '../../db/schema/teams';
import { templates } from '../../db/schema/templates';
import { vendors } from '../../db/schema/vendors';
import { workorders } from '../../db/schema/workorders';
import { tellAssigned } from '../notifications/about';
import { wallClock } from './dates';
import { nextNumber } from '../../core/numbers';
import { nextVersionId } from './procedure';
import { spec } from './query';

type Row = typeof workorders.$inferSelect;

/** Of these ids, the ones whose record still exists. */
export async function living(ctx: Ctx, table: typeof assets | typeof parts | typeof locations | typeof teams | typeof vendors | typeof customers | typeof categories | typeof templates, ids: (string | null)[]): Promise<Set<string>> {
  const wanted = ids.filter((id) => id !== null);
  if (!wanted.length) return new Set();
  const t = table as typeof teams;
  const rows = await ctx.db.select({ id: t.id }).from(t).where(and(eq(t.organizationId, ctx.orgId), isNull(t.deletedAt), inArray(t.id, wanted)));
  return new Set(rows.map((r) => r.id));
}

/** Whether or not the person asking may see them. */
export const subsOf = (ctx: Ctx, parentId: string): Promise<Row[]> =>
  ctx.db.select().from(workorders).where(and(eq(workorders.organizationId, ctx.orgId), isNull(workorders.deletedAt), eq(workorders.parentId, parentId))).orderBy(asc(workorders.number));

/** The same work again, moved by some days. People who have left and deleted records are dropped. */
async function copyWorkOrder(ctx: Ctx, from: Row, days: number, parentId: string | null = null): Promise<Row> {
  const links = await ctx.db.select().from(recordLinks).where(eq(recordLinks.fromId, from.id));
  const linked = (type: string) => links.filter((l) => l.toType === type).map((l) => l.toId);
  const people = await personRefs(ctx, linked('person'));
  const keep = new Set([
    ...linked('person').filter((id) => people.get(id)?.active),
    ...(await living(ctx, teams, linked('team'))),
    ...(await living(ctx, vendors, linked('vendor'))),
    ...(await living(ctx, categories, linked('category'))),
    ...(await living(ctx, locations, [from.locationId])),
    ...(await living(ctx, assets, [from.assetId])),
    ...(await living(ctx, customers, [from.customerId])),
  ]);
  const ref = (id: string | null) => (id && keep.has(id) ? id : null);
  const { templateId, title, description, priority, workType, estimatedMinutes, dueTime, startTime, recurrence, createdBy } = from;
  const now = ctx.now();
  const [row] = await ctx.db
    .insert(workorders)
    .values({
      organizationId: ctx.orgId,
      number: await nextNumber(ctx),
      previousId: from.id,
      parentId,
      templateId, title, description, priority, workType, estimatedMinutes, dueTime, startTime, recurrence, createdBy,
      procedureVersionId: await nextVersionId(ctx, from.procedureVersionId),
      locationId: ref(from.locationId),
      assetId: ref(from.assetId),
      customerId: ref(from.customerId),
      dueDate: from.dueDate && addDays(from.dueDate, days),
      startDate: from.startDate && addDays(from.startDate, days),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  const kept = links.filter((l) => keep.has(l.toId)).map((l) => ({ ...l, fromId: row!.id }));
  if (kept.length) await ctx.db.insert(recordLinks).values(kept);
  const planned = await ctx.db.select().from(plannedParts).where(eq(plannedParts.ownerId, from.id));
  const known = new Set([...(await living(ctx, parts, planned.map((p) => p.partId))), ...(await living(ctx, locations, planned.map((p) => p.locationId)))]);
  const needed = planned.filter((p) => known.has(p.partId)).map((p) => ({ ...p, ownerId: row!.id, locationId: p.locationId && known.has(p.locationId) ? p.locationId : null }));
  if (needed.length) await ctx.db.insert(plannedParts).values(needed);
  const files = await ctx.db.select().from(fileLinks).where(and(eq(fileLinks.subjectType, 'workorder'), eq(fileLinks.subjectId, from.id)));
  if (files.length) await ctx.db.insert(fileLinks).values(files.map((f) => ({ ...f, subjectId: row!.id })));
  await recordActivity(ctx, { subjectType: 'workorder', subjectId: row!.id, verb: 'repeated', changes: { previous: { from: null, to: from.number } } });
  if (!parentId) await tellAssigned(ctx, row!);
  return row!;
}

/** Once repeating work is done. The organization's changes are saved one at a time, so there is never a second successor. */
export async function createNext(ctx: Ctx, from: Row): Promise<void> {
  if (!from.recurrence || !from.dueDate) return;
  if (await ctx.db.$count(workorders, eq(workorders.previousId, from.id))) return;
  const due = nextDue(from.recurrence, from.dueDate, wallClock(ctx.now(), ctx.timeZone).date, from.plannedDate ?? from.dueDate);
  const days = daysBetween(from.dueDate, due);
  const next = await copyWorkOrder(ctx, from, days);
  for (const sub of await subsOf(ctx, from.id)) await copyWorkOrder(ctx, sub, days, next.id);
}

const FUTURE_LIMIT = 2000;

/** Where repeating work will come back, worked out from what is still open. */
export async function futureWorkOrders(ctx: Ctx, { from, to }: z.output<typeof calendarRange>, params: ListParams): Promise<FutureWorkOrder[]> {
  const where = and(sql`${workorders.recurrence} is not null`, ne(workorders.status, 'done'), sql`${workorders.dueDate} < ${to}::date`);
  const { items } = await listQuery(ctx, { ...spec, where }, { ...params, sort: 'dueDate:asc', limit: FUTURE_LIMIT, offset: 0 });
  const today = wallClock(ctx.now(), ctx.timeZone).date;
  const first = from > today ? from : today;
  const future: FutureWorkOrder[] = [];
  for (const { id, number, title, priority, dueTime, dueDate, plannedDate, recurrence } of items) {
    for (let d = nextDue(recurrence!, dueDate!, first, plannedDate ?? dueDate!); d <= to; d = nextDate(recurrence!, d)) future.push({ id, number, title, priority, dueDate: d, dueTime });
    if (future.length >= FUTURE_LIMIT) break;
  }
  return future;
}
