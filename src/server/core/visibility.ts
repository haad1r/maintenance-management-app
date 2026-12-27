import { and, eq, isNull, or, sql, type SQL } from 'drizzle-orm';
import { ROLE_PRESETS, type Permission } from '../../shared/permissions';
import type { Db } from '../db/client';
import { recordLinks } from '../db/schema/links';
import { memberships, organizations } from '../db/schema/org';
import { purchaseOrders } from '../db/schema/purchaseorders';
import { requests } from '../db/schema/requests';
import { roles } from '../db/schema/roles';
import { teamMembers, teams } from '../db/schema/teams';
import { workorders } from '../db/schema/workorders';

/** Built-in roles take theirs from the code, so they stay current. */
export const permissionsOf = (r: Pick<typeof roles.$inferSelect, 'preset' | 'permissions'>): Permission[] =>
  r.preset ? ROLE_PRESETS[r.preset].permissions : r.permissions;

type Who = { orgId: string; userId: string };

/** Assigned to this person, or to a team they are in. */
export const assignedTo = (userId: string | SQL): SQL => sql`exists (
  select 1 from ${recordLinks} where ${recordLinks.fromId} = ${workorders.id} and (
    (${recordLinks.toType} = 'person' and ${recordLinks.toId} = ${userId})
    or (${recordLinks.toType} = 'team' and ${recordLinks.toId} in (
      select ${teamMembers.teamId} from ${teamMembers}
      join ${teams} on ${teams.id} = ${teamMembers.teamId} and ${teams.deletedAt} is null
      where ${teamMembers.userId} = ${userId}))))`;

/** Limited people see only work that is assigned to them or their teams, or that they created. */
export const workOrderVisibility = (ctx: Who & { visibility: 'full' | 'limited' }): SQL | undefined =>
  ctx.visibility === 'full' ? undefined : or(eq(workorders.createdBy, ctx.userId), assignedTo(ctx.userId));

/** People who decide about requests see them all; everyone else sees what they asked for. */
export const requestVisibility = (ctx: Who & { permissions: Set<Permission> }): SQL | undefined =>
  ctx.permissions.has('request.decide') ? undefined : eq(requests.createdBy, ctx.userId);

/** Whoever approves orders sees them. A rule can also ask someone whatever their role, so they see that one. Nobody sees any while the feature is off. */
export const orderVisibility = (ctx: Who & { permissions: Set<Permission>; purchaseOrders?: boolean }): SQL | undefined =>
  !ctx.purchaseOrders ? sql`false` : ctx.permissions.has('purchaseorder.view') || ctx.permissions.has('purchaseorder.approve') ? undefined : sql`${ctx.userId}::uuid = any(${purchaseOrders.approverIds})`;

/** Everyone who may see one request. */
export async function requestAudience(ctx: Who & { db: Db }, requestId: string): Promise<string[]> {
  const rows = await ctx.db
    .select({ userId: memberships.userId, role: roles, createdBy: requests.createdBy })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .innerJoin(requests, and(eq(requests.organizationId, memberships.organizationId), eq(requests.id, requestId)))
    .where(and(eq(memberships.organizationId, ctx.orgId), eq(memberships.status, 'active'), isNull(roles.deletedAt)));
  const sees = (r: (typeof rows)[number]) => {
    const mine = permissionsOf(r.role);
    return mine.includes('request.view') && (r.createdBy === r.userId || mine.includes('request.decide'));
  };
  return rows.filter(sees).map((r) => r.userId);
}

/** Everyone who may see one work order, for telling their open screens about it. */
export async function workOrderAudience(ctx: Who & { db: Db }, workOrderId: string): Promise<string[]> {
  const rows = await ctx.db
    .select({ userId: memberships.userId, role: roles })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .innerJoin(workorders, and(eq(workorders.organizationId, memberships.organizationId), eq(workorders.id, workOrderId)))
    .where(
      and(
        eq(memberships.organizationId, ctx.orgId),
        eq(memberships.status, 'active'),
        isNull(roles.deletedAt),
        or(
          eq(roles.preset, 'administrator'),
          sql`coalesce(${memberships.visibility}, ${organizations.defaultVisibility}) = 'full'`,
          eq(workorders.createdBy, memberships.userId),
          assignedTo(sql`${memberships.userId}`),
        ),
      ),
    );
  return rows.filter((r) => permissionsOf(r.role).includes('workorder.view')).map((r) => r.userId);
}
