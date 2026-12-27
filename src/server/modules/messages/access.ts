import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { inTx, scoped, type Ctx } from '../../core/context';
import { can, requirePermission } from '../../core/permissions';
import { notFound } from '../../core/records';
import { permissionsOf } from '../../core/visibility';
import { conversationMembers, conversations, messages } from '../../db/schema/messages';
import { memberships, organizations } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';
import { teamMembers, teams } from '../../db/schema/teams';

export type ConversationRow = typeof conversations.$inferSelect;

/** Everyone who may use messages, in the order they joined. */
export async function participants(ctx: Ctx): Promise<{ userId: string; joinedAt: Date }[]> {
  const rows = await ctx.db
    .select({ userId: memberships.userId, joinedAt: memberships.createdAt, role: roles })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(and(scoped(ctx, memberships), eq(memberships.status, 'active')))
    .orderBy(asc(memberships.createdAt), asc(memberships.id));
  return rows.filter((r) => permissionsOf(r.role).includes('message.use')).map(({ role, ...who }) => who);
}

const liveTeamMembers = (ctx: Ctx) =>
  ctx.db.select({ teamId: teamMembers.teamId, userId: teamMembers.userId }).from(teamMembers).innerJoin(teams, eq(teams.id, teamMembers.teamId)).where(scoped(ctx, teams));

/** The people in each of these conversations now. */
export async function peopleIn(ctx: Ctx, rows: ConversationRow[]): Promise<Map<string, string[]>> {
  const everyone = (await participants(ctx)).map((p) => p.userId);
  const inTeams = rows.some((r) => r.kind === 'team') ? await liveTeamMembers(ctx) : [];
  const own = rows.filter((r) => r.kind === 'direct' || r.kind === 'group').map((r) => r.id);
  const chosen = own.length ? await ctx.db.select().from(conversationMembers).where(inArray(conversationMembers.conversationId, own)) : [];
  return new Map(rows.map((r) => {
    if (r.kind === 'all') return [r.id, everyone];
    const ids = r.kind === 'team' ? inTeams.filter((m) => m.teamId === r.teamId).map((m) => m.userId) : chosen.filter((m) => m.conversationId === r.id).map((m) => m.userId);
    return [r.id, everyone.filter((id) => ids.includes(id))];
  }));
}

/** Conversations this person is in now. Having been in one opens nothing. */
export const isIn = (ctx: Ctx): SQL =>
  and(
    eq(conversations.organizationId, ctx.orgId),
    or(
      and(eq(conversations.kind, 'all'), sql`exists (select 1 from ${organizations} where ${organizations.id} = ${conversations.organizationId} and ${organizations.allTeamEnabled})`),
      sql`exists (select 1 from ${teamMembers} join ${teams} on ${teams.id} = ${teamMembers.teamId} and ${teams.deletedAt} is null
        where ${teamMembers.teamId} = ${conversations.teamId} and ${teamMembers.userId} = ${ctx.userId})`,
      sql`exists (select 1 from ${conversationMembers} where ${conversationMembers.conversationId} = ${conversations.id} and ${conversationMembers.userId} = ${ctx.userId})`,
    ),
  )!;

/** What is missing for the organization and its teams: conversations, and notices of who joined them. */
async function missing(ctx: Ctx) {
  const [org] = await ctx.db.select({ on: organizations.allTeamEnabled }).from(organizations).where(eq(organizations.id, ctx.orgId));
  const everyone = await participants(ctx);
  const teamRows = await ctx.db.select({ id: teams.id }).from(teams).where(scoped(ctx, teams)).orderBy(asc(teams.createdAt), asc(teams.id));
  const members = await liveTeamMembers(ctx);
  const existing = await ctx.db.select().from(conversations).where(and(eq(conversations.organizationId, ctx.orgId), inArray(conversations.kind, ['all', 'team'])));
  const welcomed = await ctx.db
    .select({ conversationId: messages.conversationId, userId: messages.authorId })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(messages.organizationId, ctx.orgId), eq(messages.kind, 'joined'), inArray(conversations.kind, ['all', 'team'])));
  const teamPeople = (teamId: string) => everyone.filter((p) => members.some((m) => m.teamId === teamId && m.userId === p.userId)).map((p) => ({ ...p, joinedAt: ctx.now() }));
  const wanted = [
    ...(org!.on ? [{ kind: 'all' as const, key: 'all', teamId: null, people: everyone }] : []),
    ...teamRows.map(({ id }) => ({ kind: 'team' as const, key: `team:${id}`, teamId: id, people: teamPeople(id) })),
  ];
  return wanted
    .map(({ people, ...conversation }) => {
      const id = existing.find((e) => e.key === conversation.key)?.id;
      return { ...conversation, id, people: people.filter((p) => !welcomed.some((w) => w.conversationId === id && w.userId === p.userId)) };
    })
    .filter((w) => !w.id || w.people.length);
}

export const welcome = (ctx: Ctx, conversationId: string, people: { userId: string; joinedAt: Date }[]) =>
  ctx.db.insert(messages).values(people.map((p) => ({ organizationId: ctx.orgId, conversationId, authorId: p.userId, kind: 'joined' as const, createdAt: p.joinedAt }))).onConflictDoNothing();

/**
 * Brings conversations in line with the organization and its teams. Does nothing when they already are.
 * Only the list and the unread number need it, and every open screen asks for those.
 */
export async function prepare(ctx: Ctx): Promise<void> {
  requirePermission(ctx, 'message.use');
  if (!(await missing(ctx)).length) return;
  await inTx(ctx, async (tx) => {
    for (const { id, kind, key, teamId, people } of await missing(tx)) {
      const conversationId = id ?? (await tx.db.insert(conversations).values({ organizationId: tx.orgId, kind, key, teamId, createdAt: tx.now() }).returning({ id: conversations.id }))[0]!.id;
      if (people.length) await welcome(tx, conversationId, people);
    }
  });
}

export async function findConversation(ctx: Ctx, id: string): Promise<ConversationRow> {
  requirePermission(ctx, 'message.use');
  const [row] = await ctx.db.select().from(conversations).where(and(isIn(ctx), eq(conversations.id, id)));
  if (!row) throw notFound();
  return row;
}

/** Messages this person may read. Use with a join to their conversation. */
export const readable = (ctx: Ctx): SQL => and(isIn(ctx), isNull(messages.deletedAt))!;

/** For files: whether one of these messages is readable here. */
export async function canReadAny(ctx: Ctx, messageIds: string[]): Promise<boolean> {
  if (!messageIds.length || !can(ctx, 'message.use')) return false;
  const rows = await ctx.db.select({ id: messages.id }).from(messages).innerJoin(conversations, eq(conversations.id, messages.conversationId)).where(and(readable(ctx), inArray(messages.id, messageIds))).limit(1);
  return rows.length > 0;
}
