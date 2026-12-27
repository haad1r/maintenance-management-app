import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createTeam, Team, updateTeam } from '../../../shared/contracts/people';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { listQuery, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs, requireActivePeople } from '../../core/people';
import { can, requireOwnOrAny, requirePermission } from '../../core/permissions';
import { diff, invalid, notFound, stale } from '../../core/records';
import { teamMembers, teams } from '../../db/schema/teams';

type Row = typeof teams.$inferSelect;
type MemberInput = { userId: string; isAdmin: boolean };

const spec: ListSpec<typeof teams> = {
  table: teams,
  searchable: [teams.name, teams.description],
  filters: {},
  sorts: { name: teams.name, createdAt: teams.createdAt },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: Row[]): Promise<Team[]> {
  if (!rows.length) return [];
  const links = await ctx.db.select().from(teamMembers).where(inArray(teamMembers.teamId, rows.map((r) => r.id)));
  const people = await personRefs(ctx, links.map((l) => l.userId));
  return rows.map((r) => {
    const members = links
      .filter((l) => l.teamId === r.id && people.get(l.userId)?.active)
      .map((l) => ({ ...people.get(l.userId)!, isAdmin: l.isAdmin }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const { id, name, description, colour, createdBy, version } = r;
    return { id, name, description, colour, createdBy, version, members, memberCount: members.length };
  });
}

async function find(ctx: Ctx, id: string, lock = false): Promise<Row> {
  const query = ctx.db.select().from(teams).where(and(scoped(ctx, teams), eq(teams.id, id)));
  const [row] = await (lock ? query.for('update') : query);
  if (!row) throw notFound();
  return row;
}

async function requireUniqueName(ctx: Ctx, name: string, exceptId?: string) {
  const same = and(scoped(ctx, teams), sql`lower(${teams.name}) = lower(${name})`, exceptId ? ne(teams.id, exceptId) : undefined);
  if (await ctx.db.$count(teams, same)) throw invalid('name', 'Another team already has this name.');
}

/** Deactivated members are not shown, so they are left in place rather than dropped by an edit. */
async function setMembers(ctx: Ctx, teamId: string, members: MemberInput[], mayChange: boolean): Promise<string[]> {
  const current = await ctx.db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId));
  const people = await personRefs(ctx, current.map((c) => c.userId));
  const shown = current.filter((c) => people.get(c.userId)?.active);
  const visible = shown.map((c) => c.userId);
  const key = (list: MemberInput[]) => JSON.stringify(list.map((m) => [m.userId, m.isAdmin]).sort());
  if (key(shown) === key(members)) return visible;
  // Being in a team shows its work to people who otherwise see only their own.
  if (!mayChange) throw new AppError('forbidden', 'Only an Administrator or a team administrator can change who is in this team.');
  await requireActivePeople(ctx, 'members', members.map((m) => m.userId));
  if (visible.length) await ctx.db.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), inArray(teamMembers.userId, visible)));
  if (members.length) await ctx.db.insert(teamMembers).values(members.map((m) => ({ ...m, teamId, organizationId: ctx.orgId })));
  return visible;
}

export async function listTeams(ctx: Ctx, params: ListParams): Promise<Page<Team>> {
  requirePermission(ctx, 'team.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getTeam(ctx: Ctx, id: string): Promise<Team> {
  requirePermission(ctx, 'team.view');
  return (await present(ctx, [await find(ctx, id)]))[0]!;
}

export async function addTeam(ctx: Ctx, { members, ...fields }: z.output<typeof createTeam>): Promise<Team> {
  requirePermission(ctx, 'team.create');
  return inTx(ctx, async (tx) => {
    await requireUniqueName(tx, fields.name);
    const now = tx.now();
    const [row] = await tx.db.insert(teams).values({ ...fields, organizationId: tx.orgId, createdBy: tx.userId, createdAt: now, updatedAt: now }).returning();
    await setMembers(tx, row!.id, members, true);
    await recordActivity(tx, { subjectType: 'team', subjectId: row!.id, verb: 'created' });
    return (await present(tx, [row!]))[0]!;
  });
}

export async function changeTeam(ctx: Ctx, id: string, { version, members, ...patch }: z.output<typeof updateTeam>): Promise<Team> {
  return inTx(ctx, async (tx) => {
    const before = await find(tx, id, true);
    const leads = await tx.db.$count(
      teamMembers,
      and(eq(teamMembers.teamId, id), eq(teamMembers.userId, tx.userId), eq(teamMembers.isAdmin, true)),
    );
    if (!leads) requireOwnOrAny(tx, 'team', 'edit', before.createdBy);
    if (before.version !== version) throw stale();
    if (patch.name) await requireUniqueName(tx, patch.name, id);
    const changes = diff<Row>(before, patch);
    if (members) {
      const from = await setMembers(tx, id, members, leads > 0 || before.createdBy === tx.userId || can(tx, 'people.manage'));
      const to = members.map((m) => m.userId);
      if (JSON.stringify([...from].sort()) !== JSON.stringify([...to].sort())) changes.members = { from, to };
    }
    const [row] = await tx.db.update(teams).set({ ...patch, version: version + 1, updatedAt: tx.now() }).where(eq(teams.id, id)).returning();
    await recordActivity(tx, { subjectType: 'team', subjectId: id, verb: 'updated', changes });
    return (await present(tx, [row!]))[0]!;
  });
}

export async function removeTeam(ctx: Ctx, id: string): Promise<void> {
  await inTx(ctx, async (tx) => {
    const row = await find(tx, id, true);
    requireOwnOrAny(tx, 'team', 'delete', row.createdBy);
    await tx.db.update(teams).set({ deletedAt: tx.now(), version: row.version + 1 }).where(eq(teams.id, id));
    await recordActivity(tx, { subjectType: 'team', subjectId: id, verb: 'deleted' });
  });
}
