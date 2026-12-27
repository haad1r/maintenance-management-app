import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { WORKORDER_STATUSES, type WorkOrder } from '../../../shared/contracts/workorder';
import type { WorkloadPage, workloadQuery } from '../../../shared/contracts/workload';
import type { Page } from '../../../shared/filters';
import { addDays, daysBetween } from '../../../shared/recurrence';
import { capacityOn, layOut, shares, USUAL } from '../../../shared/workload';
import { scoped, type Ctx } from '../../core/context';
import { buildWhere, type ListParams } from '../../core/listing';
import { personRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { users } from '../../db/schema/auth';
import { recordLinks } from '../../db/schema/links';
import { memberships } from '../../db/schema/org';
import { rotations } from '../../db/schema/rotations';
import { workorders } from '../../db/schema/workorders';
import { isLate, spec } from './query';
import { listWorkOrders } from './service';

/** Enough for a busy week, and little enough to draw. */
const MOST = 1000;

const ofPeople = (ids?: string[]): SQL => sql`exists (select 1 from ${recordLinks} where ${recordLinks.fromId} = ${workorders.id}
  and ${recordLinks.toType} = 'person' ${ids ? sql`and ${inArray(recordLinks.toId, ids)}` : sql``})`;
const isUnscheduled = (ctx: Ctx): SQL => and(sql`${workorders.status} <> 'done'`, or(isNull(workorders.dueDate), sql`not ${ofPeople()}`, isLate(ctx)))!;

/** Those whose days are shown. Who sees only their own work sees only their own days, since others would look free. */
const staffOf = (ctx: Ctx, only: string[]) =>
  ctx.db
    .select({ id: memberships.userId, startDate: rotations.startDate, minutes: rotations.minutes })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(rotations, eq(rotations.id, memberships.rotationId))
    .where(and(
      scoped(ctx, memberships),
      eq(memberships.status, 'active'),
      eq(memberships.schedulable, true),
      ctx.visibility === 'limited' || !can(ctx, 'people.view') ? eq(memberships.userId, ctx.userId) : undefined,
      only.length ? inArray(memberships.userId, only) : undefined,
    ))
    .orderBy(asc(sql`lower(${users.name})`));

export async function workload(ctx: Ctx, { on, people: only }: z.output<typeof workloadQuery>, params: ListParams): Promise<WorkloadPage> {
  requirePermission(ctx, 'workorder.view');
  // The usual week starts on a Monday.
  const from = addDays(on, -(((daysBetween(USUAL.startDate, on) % 7) + 7) % 7));
  const to = addDays(from, 6);
  const staff = await staffOf(ctx, only);
  const ids = staff.map((s) => s.id);
  const inWeek = and(sql`${workorders.dueDate} >= ${from}::date and least(${workorders.startDate}, ${workorders.dueDate}) <= ${to}::date`, ids.length ? ofPeople(ids) : sql`false`)!;
  const { items: work, total } = await listWorkOrders(ctx, { ...params, sort: 'dueDate:asc', limit: MOST, offset: 0 }, inWeek);
  const byStatus = await ctx.db.select({ status: workorders.status, count: sql<number>`count(*)::int` }).from(workorders).where(buildWhere(ctx, { ...spec, where: inWeek }, params)).groupBy(workorders.status);
  const unscheduled = await ctx.db.$count(workorders, buildWhere(ctx, { ...spec, where: isUnscheduled(ctx) }, params));

  const refs = await personRefs(ctx, ids);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const people = staff.map(({ id, startDate, minutes }) => {
    const cycle = startDate && minutes ? { startDate, minutes } : null;
    const days = new Map(dates.map((date) => [date, { date, capacityMinutes: capacityOn(cycle, date), plannedMinutes: 0, work: [] as { id: string; minutes: number }[] }]));
    for (const wo of work) {
      // In one order, so that a share stays with the same person whoever else is being looked at.
      const at = wo.assignees.map((a) => a.id).sort().indexOf(id);
      if (at < 0) continue;
      for (const { date, minutes: part } of layOut(shares(wo.estimatedMinutes, wo.assignees.length)[at]!, wo, cycle)) {
        const day = days.get(date);
        if (!day) continue;
        day.plannedMinutes += part;
        day.work.push({ id: wo.id, minutes: part });
      }
    }
    return { person: refs.get(id)!, days: [...days.values()] };
  });
  const counts = Object.fromEntries(WORKORDER_STATUSES.map((s) => [s, byStatus.find((b) => b.status === s)?.count ?? 0])) as WorkloadPage['counts'];
  return { from, to, people, work, total, counts, unscheduled };
}

/** What still has to be given a day or a person. */
export const unscheduledWork = (ctx: Ctx, params: ListParams): Promise<Page<WorkOrder>> =>
  listWorkOrders(ctx, { ...params, sort: params.sort ?? 'priority:desc' }, isUnscheduled(ctx));
