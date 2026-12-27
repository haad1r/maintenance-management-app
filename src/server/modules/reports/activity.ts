import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { ActivityItem, activityQuery } from '../../../shared/contracts/report';
import type { Page } from '../../../shared/filters';
import type { Ctx } from '../../core/context';
import { filterWhere } from '../../core/listing';
import { requirePermission } from '../../core/permissions';
import { workOrderVisibility } from '../../core/visibility';
import { activity } from '../../db/schema/activity';
import { comments } from '../../db/schema/comments';
import { workorders } from '../../db/schema/workorders';
import { presentFeed } from '../comments/service';
import { spec } from '../workorders/query';

/** What happened to work orders, newest first. Of deleted ones it shows that they were, but no longer what was said. */
export async function recentActivity(ctx: Ctx, ask: z.output<typeof activityQuery>): Promise<Page<ActivityItem>> {
  requirePermission(ctx, 'workorder.view');
  const main = or(inArray(activity.verb, ['created', 'deleted', 'commented']), and(eq(activity.verb, 'status_changed'), sql`${activity.changes}->'status'->>'to' = 'done'`));
  const where = and(
    eq(activity.organizationId, ctx.orgId),
    eq(activity.subjectType, 'workorder'),
    eq(workorders.organizationId, ctx.orgId),
    workOrderVisibility(ctx),
    ...filterWhere(ctx, spec.filters, ask.filter),
    isNull(comments.deletedAt),
    or(isNull(comments.id), isNull(workorders.deletedAt)),
    ask.comments ? undefined : isNull(comments.id),
    ask.updates ? undefined : main,
  );
  const rows = await ctx.db
    .select()
    .from(activity)
    .innerJoin(workorders, eq(workorders.id, activity.subjectId))
    .leftJoin(comments, eq(comments.activitySeq, activity.seq))
    .where(where)
    .orderBy(desc(activity.seq))
    .limit(ask.limit)
    .offset(ask.offset);
  const [count] = await ctx.db
    .select({ total: sql<number>`count(*)::int` })
    .from(activity)
    .innerJoin(workorders, eq(workorders.id, activity.subjectId))
    .leftJoin(comments, eq(comments.activitySeq, activity.seq))
    .where(where);
  const entries = await presentFeed(ctx, rows);
  return {
    items: entries.map((e, i) => {
      const { id, number, title, dueDate, deletedAt } = rows[i]!.workorders;
      return { ...e, id: String(e.seq), workOrder: { id, number, title, dueDate, deleted: deletedAt !== null } };
    }),
    total: count!.total,
  };
}
