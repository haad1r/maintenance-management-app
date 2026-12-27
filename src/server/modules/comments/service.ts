import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createComment, FeedEntry } from '../../../shared/contracts/comment';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { findRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { publish } from '../../core/events';
import type { ListParams } from '../../core/listing';
import { personRefs } from '../../core/people';
import { requireOwnOrAny, requirePermission } from '../../core/permissions';
import { invalid, notFound } from '../../core/records';
import { workOrderAudience } from '../../core/visibility';
import { activity } from '../../db/schema/activity';
import { comments, workorderReads } from '../../db/schema/comments';
import { workorders } from '../../db/schema/workorders';
import { filesOf, linkFiles } from '../files/service';
import { tellComment } from '../notifications/about';
import { activeShares } from '../shares/active';
import { readAbout, requote } from '../notifications/notify';

type Activity = typeof activity.$inferSelect;
type Comment = typeof comments.$inferSelect;

/** Entries of a history, with their comments. */
export async function presentFeed(ctx: Ctx, rows: { activity: Activity; comments: Comment | null }[]): Promise<FeedEntry[]> {
  const people = await personRefs(ctx, rows.flatMap((r) => [r.activity.actorId, ...(r.comments?.mentions ?? [])]));
  const files = await filesOf(ctx, 'comment', rows.flatMap((r) => r.comments?.id ?? []));
  return rows.map(({ activity: entry, comments: comment }) => {
    const base = { seq: entry.seq, actor: people.get(entry.actorId ?? '') ?? null, guest: entry.guestName, at: entry.createdAt };
    if (!comment) return { ...base, kind: 'change', verb: entry.verb, changes: entry.changes };
    const { id, body, mentions, editedAt, shareId } = comment;
    return {
      ...base,
      kind: 'comment',
      comment: { id, body, editedAt, shared: shareId !== null, mentions: mentions.flatMap((m) => people.get(m) ?? []), files: files.get(id)!.files },
    };
  });
}

/** Comments and changes in one list. A deleted comment leaves nothing behind. */
export async function readFeed(ctx: Ctx, workorderId: string, params: Pick<ListParams, 'limit' | 'offset'>): Promise<Page<FeedEntry>> {
  requirePermission(ctx, 'workorder.view');
  await findRecord(ctx, workorders, workorderId);
  const where = and(scoped(ctx, activity), eq(activity.subjectType, 'workorder'), eq(activity.subjectId, workorderId), isNull(comments.deletedAt));
  const joined = () => ctx.db.select().from(activity).leftJoin(comments, eq(comments.activitySeq, activity.seq)).where(where);
  const rows = await joined().orderBy(desc(activity.seq)).limit(params.limit).offset(params.offset);
  const [count] = await ctx.db
    .select({ total: sql<number>`count(*)::int` })
    .from(activity)
    .leftJoin(comments, eq(comments.activitySeq, activity.seq))
    .where(where);
  return { items: await presentFeed(ctx, rows), total: count!.total };
}

async function readEntry(ctx: Ctx, commentId: string): Promise<FeedEntry> {
  const rows = await ctx.db.select().from(activity).innerJoin(comments, eq(comments.activitySeq, activity.seq)).where(and(scoped(ctx, comments), eq(comments.id, commentId)));
  return (await presentFeed(ctx, rows))[0]!;
}

/** Call inside `inTx`. The caller checks that this person may write here. */
export async function insertComment(tx: Ctx, workorderId: string, { body, mentions, fileIds, shareId }: { body: string; mentions: string[]; fileIds: string[]; shareId: string | null }): Promise<string> {
  const id = crypto.randomUUID();
  const order = await findRecord(tx, workorders, workorderId, true);
  const audience = await workOrderAudience(tx, workorderId);
  if (mentions.some((m) => !audience.includes(m))) throw invalid('mentions', 'You can only mention people who can see this work order.');
  const activitySeq = await recordActivity(tx, { subjectType: 'workorder', subjectId: workorderId, verb: 'commented', audience });
  await tx.db.insert(comments).values({ id, organizationId: tx.orgId, workorderId, authorId: tx.userId || null, shareId, activitySeq, body, mentions, createdAt: tx.now() });
  await linkFiles(tx, 'comment', id, { files: fileIds });
  await tellComment(tx, order, id, body, mentions);
  return id;
}

export async function addComment(ctx: Ctx, workorderId: string, { shared, ...input }: z.output<typeof createComment>): Promise<FeedEntry> {
  requirePermission(ctx, 'workorder.view');
  requirePermission(ctx, 'comment.create');
  const id = await inTx(ctx, async (tx) => {
    await findRecord(tx, workorders, workorderId);
    const shareId = shared ? (await activeShares(tx, [workorderId])).get(workorderId) : null;
    if (shareId === undefined) throw invalid('shared', 'This work order is not shared any more, so only your own people can see comments.');
    return insertComment(tx, workorderId, { ...input, shareId });
  });
  return readEntry(ctx, id);
}

async function changeComment(ctx: Ctx, id: string, patch: Partial<Comment>): Promise<void> {
  requirePermission(ctx, 'workorder.view');
  await inTx(ctx, async (tx) => {
    const [row] = await tx.db.select().from(comments).where(and(scoped(tx, comments), eq(comments.id, id))).for('update');
    if (!row) throw notFound();
    const order = await findRecord(tx, workorders, row.workorderId);
    // Nobody here wrote what an outsider said, but it can be taken away.
    if (row.authorId === null && patch.deletedAt) requireOwnOrAny(tx, 'workorder', 'edit', order.createdBy);
    else if (row.authorId !== tx.userId) throw new AppError('forbidden', 'You can only change your own comments.');
    await tx.db.update(comments).set(patch).where(eq(comments.id, id));
    if (patch.deletedAt || patch.body !== undefined) await requote(tx, id, patch.deletedAt ? null : patch.body!);
    publish(tx, { type: 'comment_changed', subjectType: 'workorder', subjectId: row.workorderId, audience: await workOrderAudience(tx, row.workorderId) });
  });
}

export async function editComment(ctx: Ctx, id: string, body: string): Promise<FeedEntry> {
  await changeComment(ctx, id, { body, editedAt: ctx.now() });
  return readEntry(ctx, id);
}

export const removeComment = (ctx: Ctx, id: string) => changeComment(ctx, id, { deletedAt: ctx.now() });

export async function markWorkOrderRead(ctx: Ctx, workorderId: string, seen?: number): Promise<void> {
  requirePermission(ctx, 'workorder.view');
  await findRecord(ctx, workorders, workorderId);
  const [newest] = await ctx.db
    .select({ seq: sql<number>`coalesce(max(${activity.seq}), 0)::int` })
    .from(activity)
    .where(and(scoped(ctx, activity), eq(activity.subjectType, 'workorder'), eq(activity.subjectId, workorderId)));
  const seq = Math.min(seen ?? Infinity, newest!.seq);
  await ctx.db
    .insert(workorderReads)
    .values({ organizationId: ctx.orgId, workorderId, userId: ctx.userId, seq })
    .onConflictDoUpdate({ target: [workorderReads.workorderId, workorderReads.userId], set: { seq: sql`greatest(${workorderReads.seq}, ${seq})` } });
  await readAbout(ctx, workorderId);
}
