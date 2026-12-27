import { signedUp } from './invites';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { forgetDevices } from '../push/routes';
import type { Person, TeamRef, updatePerson } from '../../../shared/contracts/people';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { linkFilter, listQuery, textFilter, uuidFilter, type ListParams, type ListSpec } from '../../core/listing';
import { avatarUrl } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { diff, invalid, notFound, stale } from '../../core/records';
import { users } from '../../db/schema/auth';
import { memberships, organizations } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';
import { teamMembers, teams } from '../../db/schema/teams';
import { getRole, requireHolds, rolePermissions } from '../roles/service';

type Membership = typeof memberships.$inferSelect;

const userField = (column: typeof users.name | typeof users.email) =>
  sql`(select lower(${column}) from ${users} where ${users.id} = ${memberships.userId})`;

const spec: ListSpec<typeof memberships> = {
  table: memberships,
  searchable: [userField(users.name), userField(users.email)],
  filters: {
    status: textFilter(memberships.status, ['active', 'deactivated']),
    role: uuidFilter(memberships.roleId),
    team: linkFilter((ids) => sql`exists (
      select 1 from ${teamMembers} join ${teams} on ${teams.id} = ${teamMembers.teamId} and ${teams.deletedAt} is null
      where ${teamMembers.userId} = ${memberships.userId} and ${teamMembers.organizationId} = ${memberships.organizationId}
      ${ids ? sql`and ${inArray(teamMembers.teamId, ids)}` : sql``})`),
  },
  sorts: {
    role: sql`(select lower(${roles.name}) from ${roles} where ${roles.id} = ${memberships.roleId})`,
    name: userField(users.name), email: userField(users.email), lastVisitAt: memberships.lastVisitAt,
  },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: Membership[]): Promise<Person[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.userId);
  const people = new Map((await ctx.db.select().from(users).where(inArray(users.id, ids))).map((u) => [u.id, u]));
  const roleNames = new Map((await ctx.db.select().from(roles).where(eq(roles.organizationId, ctx.orgId))).map((r) => [r.id, r.name]));
  const links = await ctx.db
    .select({ userId: teamMembers.userId, id: teams.id, name: teams.name, colour: teams.colour })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(and(scoped(ctx, teams), inArray(teamMembers.userId, ids)))
    .orderBy(teams.name);
  const teamsOf = (userId: string): TeamRef[] => links.filter((l) => l.userId === userId).map(({ id, name, colour }) => ({ id, name, colour }));
  const seesRates = can(ctx, 'people.manage') && can(ctx, 'cost.view');
  const joined = await signedUp(ids, ctx.db);
  return rows.map((m) => {
    const u = people.get(m.userId)!;
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      avatarUrl: avatarUrl(u.image),
      active: m.status === 'active',
      status: m.status,
      role: { id: m.roleId, name: roleNames.get(m.roleId) ?? '' },
      teams: teamsOf(u.id),
      visibility: m.visibility,
      schedulable: m.schedulable,
      hourlyRateCents: seesRates ? m.hourlyRateCents : null,
      lastVisitAt: m.lastVisitAt,
      signedUp: joined.has(u.id),
      version: m.version,
    };
  });
}

export async function listPeople(ctx: Ctx, params: ListParams): Promise<Page<Person>> {
  requirePermission(ctx, 'people.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

async function find(ctx: Ctx, userId: string): Promise<Membership> {
  const [row] = await ctx.db.select().from(memberships).where(and(scoped(ctx, memberships), eq(memberships.userId, userId)));
  if (!row) throw notFound();
  return row;
}

export async function getPerson(ctx: Ctx, userId: string): Promise<Person> {
  requirePermission(ctx, 'people.view');
  return (await present(ctx, [await find(ctx, userId)]))[0]!;
}

async function changeMembership(
  ctx: Ctx,
  userId: string,
  verb: string,
  change: (tx: Ctx, before: Membership) => Promise<Partial<Membership>>,
): Promise<Person> {
  requirePermission(ctx, 'people.manage');
  return inTx(ctx, async (tx) => {
    const before = await find(tx, userId);
    requireHolds(tx, rolePermissions(await getRole(tx, before.roleId)));
    const patch = await change(tx, before);
    const changes = diff(before, patch);
    if (Object.keys(changes).length > 0) {
      await tx.db.update(memberships).set({ ...patch, version: before.version + 1 }).where(eq(memberships.id, before.id));
      const admins = await tx.db
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(and(scoped(tx, memberships), eq(memberships.status, 'active'), eq(roles.preset, 'administrator')))
        .limit(1);
      if (!admins.length) throw new AppError('invalid', 'There must always be at least one active Administrator.');
      // The history says that a rate changed, not what it is.
      if (changes.hourlyRateCents) changes.hourlyRateCents = { from: null, to: null };
      await recordActivity(tx, { subjectType: 'membership', subjectId: before.id, verb, changes });
    }
    return (await present(tx, [await find(tx, userId)]))[0]!;
  });
}

export const updatePersonAccess = (ctx: Ctx, userId: string, { version, ...patch }: z.output<typeof updatePerson>) =>
  changeMembership(ctx, userId, 'updated', async (tx, before) => {
    if (before.version !== version) throw stale();
    if (patch.hourlyRateCents !== undefined) requirePermission(tx, 'cost.view');
    if (patch.roleId && patch.roleId !== before.roleId) {
      const role = await getRole(tx, patch.roleId).catch(() => {
        throw invalid('roleId', 'Choose a role from the list.');
      });
      requireHolds(tx, rolePermissions(role));
    }
    return patch;
  });

export async function setPersonStatus(ctx: Ctx, userId: string, status: Membership['status']): Promise<Person> {
  const person = await changeMembership(ctx, userId, status === 'active' ? 'reactivated' : 'deactivated', async () => ({ status }));
  if (status === 'deactivated') {
    ctx.events.disconnect(ctx.orgId, userId);
    await forgetDevices(ctx.db, userId);
  }
  return person;
}
