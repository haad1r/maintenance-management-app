import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createRole, Role, updateRole } from '../../../shared/contracts/role';
import { ROLE_PRESETS, type Permission } from '../../../shared/permissions';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { requirePermission } from '../../core/permissions';
import { diff, invalid, notFound, stale } from '../../core/records';
import { permissionsOf } from '../../core/visibility';
import { invites } from '../../db/schema/invites';
import { memberships } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';

type Row = typeof roles.$inferSelect;

export const rolePermissions = permissionsOf;

const toRole = (r: Row, userCount: number): Role => ({
  id: r.id,
  name: r.name,
  description: r.description,
  preset: r.preset,
  permissions: rolePermissions(r),
  userCount,
  version: r.version,
});

/** Nobody may hand out, or act on a role holding, permissions they lack themselves. */
export function requireHolds(ctx: Ctx, permissions: Permission[]) {
  if (permissions.some((p) => !ctx.permissions.has(p))) {
    throw new AppError('forbidden', 'You cannot manage a role with permissions you do not have.');
  }
}

/** Locked until the transaction ends, so a role cannot disappear while it is being given to someone. */
export async function getRole(ctx: Ctx, id: string): Promise<Row> {
  const [row] = await ctx.db.select().from(roles).where(and(scoped(ctx, roles), eq(roles.id, id))).for('update');
  if (!row) throw notFound();
  return row;
}

const countUsers = (ctx: Ctx, roleId: string) =>
  ctx.db.$count(memberships, and(scoped(ctx, memberships), eq(memberships.roleId, roleId), ne(memberships.status, 'deactivated')));

async function requireUniqueName(ctx: Ctx, name: string, exceptId?: string) {
  const taken = await ctx.db.$count(
    roles,
    and(scoped(ctx, roles), sql`lower(${roles.name}) = lower(${name})`, exceptId ? ne(roles.id, exceptId) : undefined),
  );
  if (taken) throw invalid('name', 'Another role already has this name.');
}

export async function listRoles(ctx: Ctx): Promise<{ items: Role[]; total: number }> {
  requirePermission(ctx, 'people.view');
  const presetOrder = sql`array_position(array['administrator','full_user','requester'], ${roles.preset})`;
  const rows = await ctx.db.select().from(roles).where(scoped(ctx, roles)).orderBy(presetOrder, asc(roles.name), asc(roles.id));
  const items = [];
  for (const r of rows) items.push(toRole(r, await countUsers(ctx, r.id)));
  return { items, total: items.length };
}

export async function addRole(ctx: Ctx, input: z.output<typeof createRole>): Promise<Role> {
  requirePermission(ctx, 'role.manage');
  const permissions = input.permissions ?? ROLE_PRESETS.full_user.permissions;
  requireHolds(ctx, permissions);
  return inTx(ctx, async (tx) => {
    await requireUniqueName(tx, input.name);
    const [row] = await tx.db.insert(roles).values({ ...input, permissions, organizationId: tx.orgId }).returning();
    await recordActivity(tx, { subjectType: 'role', subjectId: row!.id, verb: 'created' });
    return toRole(row!, 0);
  });
}

export async function changeRole(ctx: Ctx, id: string, { version, ...patch }: z.output<typeof updateRole>): Promise<Role> {
  requirePermission(ctx, 'role.manage');
  return inTx(ctx, async (tx) => {
    const before = await getRole(tx, id);
    if (before.preset) throw new AppError('invalid', 'Built-in roles cannot be changed.');
    requireHolds(tx, before.permissions);
    if (patch.permissions) requireHolds(tx, patch.permissions);
    if (before.version !== version) throw stale();
    if (patch.name) await requireUniqueName(tx, patch.name, id);
    const changes = diff<Row>(before, patch);
    if (Object.keys(changes).length === 0) return toRole(before, await countUsers(tx, id));
    const [row] = await tx.db.update(roles).set({ ...patch, version: version + 1 }).where(eq(roles.id, id)).returning();
    await recordActivity(tx, { subjectType: 'role', subjectId: id, verb: 'updated', changes });
    return toRole(row!, await countUsers(tx, id));
  });
}

export async function removeRole(ctx: Ctx, id: string, reassignToRoleId?: string): Promise<void> {
  requirePermission(ctx, 'role.manage');
  await inTx(ctx, async (tx) => {
    const role = await getRole(tx, id);
    if (role.preset) throw new AppError('invalid', 'Built-in roles cannot be deleted.');
    requireHolds(tx, role.permissions);
    const openInvites = and(eq(invites.organizationId, tx.orgId), eq(invites.roleId, id), isNull(invites.closedAt));
    const holders = and(scoped(tx, memberships), eq(memberships.roleId, id));
    if (reassignToRoleId) {
      const target = await getRole(tx, reassignToRoleId).catch(() => null);
      if (!target || target.id === id) throw invalid('reassignToRoleId', 'Choose another role.');
      requireHolds(tx, rolePermissions(target));
      await tx.db.update(memberships).set({ roleId: target.id, version: sql`${memberships.version} + 1` }).where(holders);
      await tx.db.update(invites).set({ roleId: target.id }).where(openInvites);
    } else if ((await tx.db.$count(memberships, holders)) + (await tx.db.$count(invites, openInvites)) > 0) {
      throw invalid('reassignToRoleId', 'People still have this role, counting deactivated and invited ones. Choose a role to move them to.');
    }
    await tx.db.update(roles).set({ deletedAt: tx.now(), version: role.version + 1 }).where(eq(roles.id, id));
    await recordActivity(tx, { subjectType: 'role', subjectId: id, verb: 'deleted' });
  });
}
