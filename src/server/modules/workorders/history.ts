import { addDays, formatISO, parseISO, startOfISOWeek } from 'date-fns';
import { and, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { historyQuery, HistoryWeek } from '../../../shared/contracts/workorder';
import { scoped, type Ctx } from '../../core/context';
import { requirePermission } from '../../core/permissions';
import { workorders } from '../../db/schema/workorders';
import { spec } from './query';

const iso = (d: Date) => formatISO(d, { representation: 'date' });

/** Work orders created and completed each week for one record, counted on the organization's own calendar. */
export async function workOrderHistory(ctx: Ctx, { subjectType, subjectId, from, to }: z.output<typeof historyQuery>): Promise<{ weeks: HistoryWeek[] }> {
  requirePermission(ctx, 'workorder.view');
  const about = and(scoped(ctx, workorders), spec.filters[subjectType]!({ field: subjectType, op: 'in', values: [subjectId] }, ctx));
  const perWeek = async (moment: typeof workorders.createdAt | typeof workorders.completedAt) => {
    const day = sql`(${moment} at time zone ${ctx.timeZone})::date`;
    const week = sql<string>`date_trunc('week', ${day})::date::text`;
    const rows = await ctx.db
      .select({ week, count: sql<number>`count(*)::int` })
      .from(workorders)
      .where(and(about, sql`${day} between ${from}::date and ${to}::date`))
      .groupBy(sql`1`);
    return new Map(rows.map((r) => [r.week, r.count]));
  };
  const created = await perWeek(workorders.createdAt);
  const completed = await perWeek(workorders.completedAt);
  const weeks: HistoryWeek[] = [];
  for (let monday = startOfISOWeek(parseISO(from)); iso(monday) <= to; monday = addDays(monday, 7)) {
    const start = iso(monday);
    weeks.push({ start, created: created.get(start) ?? 0, completed: completed.get(start) ?? 0 });
  }
  return { weeks };
}
