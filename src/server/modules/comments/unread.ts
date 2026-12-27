import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { scoped, type Ctx } from '../../core/context';
import { requirePermission } from '../../core/permissions';
import { assignedTo } from '../../core/visibility';
import { activity } from '../../db/schema/activity';
import { comments, workorderReads } from '../../db/schema/comments';
import { memberships } from '../../db/schema/org';
import { workorders } from '../../db/schema/workorders';

/** Changed by someone else since I last opened it, and it is mine: assigned, created or commented on. */
const isUnread = (ctx: Ctx): SQL =>
  and(
    or(
      eq(workorders.createdBy, ctx.userId),
      assignedTo(ctx.userId),
      sql`exists (select 1 from ${comments} where ${comments.workorderId} = ${workorders.id} and ${comments.authorId} = ${ctx.userId} and ${comments.deletedAt} is null)`,
    ),
    sql`exists (
      select 1 from ${activity}
      left join ${comments} on ${comments.activitySeq} = ${activity.seq}
      where ${activity.organizationId} = ${workorders.organizationId} and ${activity.subjectType} = 'workorder' and ${activity.subjectId} = ${workorders.id}
        and ${activity.actorId} is distinct from ${ctx.userId} and ${comments.deletedAt} is null
        and ${activity.seq} > coalesce((select ${workorderReads.seq} from ${workorderReads}
          where ${workorderReads.workorderId} = ${workorders.id} and ${workorderReads.userId} = ${ctx.userId}), 0)
        and ${activity.createdAt} >= (select ${memberships.createdAt} from ${memberships} where ${memberships.id} = ${ctx.membershipId}))`,
  )!;

export async function unreadAmong(ctx: Ctx, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await ctx.db.select({ id: workorders.id }).from(workorders).where(and(scoped(ctx, workorders), inArray(workorders.id, ids), isUnread(ctx)));
  return new Set(rows.map((r) => r.id));
}

export function countUnread(ctx: Ctx): Promise<number> {
  requirePermission(ctx, 'workorder.view');
  return ctx.db.$count(workorders, and(scoped(ctx, workorders), isUnread(ctx)));
}

export async function markAllRead(ctx: Ctx): Promise<void> {
  requirePermission(ctx, 'workorder.view');
  const mine = ctx.db.select({ id: workorders.id }).from(workorders).where(and(scoped(ctx, workorders), isUnread(ctx)));
  const newest = await ctx.db
    .select({ workorderId: activity.subjectId, seq: sql<number>`max(${activity.seq})::int` })
    .from(activity)
    .where(and(scoped(ctx, activity), eq(activity.subjectType, 'workorder'), inArray(activity.subjectId, mine)))
    .groupBy(activity.subjectId);
  if (!newest.length) return;
  await ctx.db
    .insert(workorderReads)
    .values(newest.map((n) => ({ ...n, organizationId: ctx.orgId, userId: ctx.userId })))
    .onConflictDoUpdate({ target: [workorderReads.workorderId, workorderReads.userId], set: { seq: sql`greatest(${workorderReads.seq}, excluded.seq)` } });
}
