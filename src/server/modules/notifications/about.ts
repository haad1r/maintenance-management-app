import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Permission } from '../../../shared/permissions';
import type { NotificationType } from '../../../shared/contracts/notification';
import type { Ctx } from '../../core/context';
import { linkedIds } from '../../core/links';
import { assignedTo, permissionsOf, workOrderAudience } from '../../core/visibility';
import { comments } from '../../db/schema/comments';
import { memberships } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';
import { teamMembers, teams } from '../../db/schema/teams';
import { workorders } from '../../db/schema/workorders';
import { type About, notify } from './notify';

type WorkOrder = Pick<typeof workorders.$inferSelect, 'id' | 'number' | 'title' | 'createdBy'>;

const membersOf = async (ctx: Ctx, teamIds: string[]): Promise<string[]> =>
  teamIds.length
    ? (await ctx.db.select({ id: teamMembers.userId }).from(teamMembers).innerJoin(teams, and(eq(teams.id, teamMembers.teamId), isNull(teams.deletedAt))).where(inArray(teams.id, teamIds))).map((m) => m.id)
    : [];

/** Active people who may do this. */
async function peopleWith(ctx: Ctx, permission: Permission) {
  const people = await ctx.db.select({ id: memberships.userId, role: roles }).from(memberships).innerJoin(roles, eq(roles.id, memberships.roleId)).where(and(eq(memberships.organizationId, ctx.orgId), eq(memberships.status, 'active')));
  return people.filter((p) => permissionsOf(p.role).includes(permission));
}

/** Tells those named, by themselves or through a team, who may see it. Gives how many that were. */
export async function tellChosen(ctx: Ctx, type: NotificationType, about: About, needs: Permission, { userIds, teamIds }: { userIds: string[]; teamIds: string[] }): Promise<number> {
  const named = [...userIds, ...(await membersOf(ctx, teamIds))];
  const told = (await peopleWith(ctx, needs)).filter((p) => named.includes(p.id));
  await notify(ctx, type, about, told.map((p) => p.id));
  return told.length;
}

/** The teams in charge of a part, or Administrators when there are none. */
export async function tellLowStock(ctx: Ctx, part: { id: string; name: string }, detail: string): Promise<void> {
  const inCharge = (await linkedIds(ctx, 'team', [part.id])).get(part.id)!;
  const members = await membersOf(ctx, inCharge);
  const seers = await peopleWith(ctx, 'part.view');
  const team = seers.filter((p) => members.includes(p.id));
  const told = team.length ? team : seers.filter((p) => p.role.preset === 'administrator');
  await notify(ctx, 'low_stock', { subjectType: 'part', subjectId: part.id, title: part.name, detail, path: `/parts/${part.id}` }, told.map((p) => p.id));
}

export const aboutWorkOrder = (w: WorkOrder) => ({ subjectType: 'workorder' as const, subjectId: w.id, title: w.title, number: w.number, path: `/workorders/${w.id}` });

/** Active people assigned by name or through a team. */
export async function assignedPeople(ctx: Pick<Ctx, 'db' | 'orgId'>, workorderId: string): Promise<string[]> {
  const rows = await ctx.db
    .select({ id: memberships.userId })
    .from(memberships)
    .innerJoin(workorders, and(eq(workorders.organizationId, memberships.organizationId), eq(workorders.id, workorderId)))
    .where(and(eq(memberships.organizationId, ctx.orgId), eq(memberships.status, 'active'), assignedTo(sql`${memberships.userId}`)));
  return rows.map((r) => r.id);
}

/** Whoever of these may see it. */
export async function seeing(ctx: Ctx, workorderId: string, ids: (string | null)[]): Promise<string[]> {
  const audience = await workOrderAudience(ctx, workorderId);
  return audience.filter((id) => ids.includes(id));
}

export async function tellAssigned(ctx: Ctx, w: WorkOrder, before: string[] = []): Promise<void> {
  const now = await assignedPeople(ctx, w.id);
  await notify(ctx, 'assigned', aboutWorkOrder(w), await seeing(ctx, w.id, now.filter((id) => !before.includes(id))));
}

export async function tellStatus(ctx: Ctx, w: WorkOrder, status: string): Promise<void> {
  await notify(ctx, 'status_changed', { ...aboutWorkOrder(w), detail: status }, await seeing(ctx, w.id, [w.createdBy, ...(await assignedPeople(ctx, w.id))]));
}

/** Those assigned, whoever made it and those who wrote before. Being mentioned says more, so it comes instead. */
export async function tellComment(ctx: Ctx, w: WorkOrder, commentId: string, body: string, mentions: string[]): Promise<void> {
  const writers = await ctx.db.selectDistinct({ id: comments.authorId }).from(comments).where(and(eq(comments.workorderId, w.id), isNull(comments.deletedAt)));
  const part = [w.createdBy, ...writers.map((r) => r.id), ...(await assignedPeople(ctx, w.id))];
  const about = { ...aboutWorkOrder(w), detail: body, sourceId: commentId };
  await notify(ctx, 'mentioned', about, mentions);
  await notify(ctx, 'commented', about, await seeing(ctx, w.id, part.filter((id) => id === null || !mentions.includes(id))));
}

