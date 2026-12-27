import { createHash, randomBytes } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { and, desc, eq, gt, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { acceptInvite, createInvites, Invite } from '../../../shared/contracts/people';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import type { Clock } from '../../core/clock';
import { inTx, lockOrg, scoped, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { queueEmail } from '../../core/outbox';
import { requireRecords } from '../../core/crud';
import { requirePermission } from '../../core/permissions';
import { invalid, notFound } from '../../core/records';
import type { Db } from '../../db/client';
import { activity } from '../../db/schema/activity';
import { accounts, users, verifications } from '../../db/schema/auth';
import { invites } from '../../db/schema/invites';
import { memberships, organizations } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';
import { teamMembers, teams } from '../../db/schema/teams';
import { getRole, requireHolds, rolePermissions } from '../roles/service';

const LIFETIME_MS = 7 * 86_400_000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const open = (ctx: Ctx) => and(eq(invites.organizationId, ctx.orgId), isNull(invites.closedAt));

async function sendLink(ctx: Ctx, baseUrl: string, email: string, token: string) {
  const [org] = await ctx.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.orgId));
  await queueEmail(
    { db: ctx.db, orgId: ctx.orgId },
    {
      to: email,
      subject: `You are invited to ${org!.name}`,
      text: `You have been invited to join ${org!.name}. Use this link within 7 days:\n\n${baseUrl}/invite/${token}`,
      sensitive: true,
    },
  );
}

const fresh = (ctx: Ctx) => {
  const token = randomBytes(24).toString('base64url');
  return { token, columns: { tokenHash: hash(token), expiresAt: new Date(ctx.now().getTime() + LIFETIME_MS) } };
};

async function present(ctx: Ctx, rows: (typeof invites.$inferSelect)[]): Promise<Invite[]> {
  const names = new Map((await ctx.db.select().from(roles).where(eq(roles.organizationId, ctx.orgId))).map((r) => [r.id, r.name]));
  return rows.map((i) => ({
    id: i.id,
    email: i.email,
    role: { id: i.roleId, name: names.get(i.roleId) ?? '' },
    expiresAt: i.expiresAt,
    expired: i.expiresAt <= ctx.now(),
  }));
}

export async function listInvites(ctx: Ctx): Promise<Page<Invite>> {
  requirePermission(ctx, 'people.manage');
  const rows = await ctx.db.select().from(invites).where(open(ctx)).orderBy(desc(invites.createdAt), invites.email);
  return { items: await present(ctx, rows), total: rows.length };
}

async function requireAssignableRole(ctx: Ctx, roleId: string) {
  const role = await getRole(ctx, roleId).catch(() => {
    throw invalid('roleId', 'Choose a role from the list.');
  });
  requireHolds(ctx, rolePermissions(role));
}

export async function invitePeople(ctx: Ctx, baseUrl: string, input: z.output<typeof createInvites>): Promise<Page<Invite>> {
  requirePermission(ctx, 'people.manage');
  return inTx(ctx, async (tx) => {
    await requireAssignableRole(tx, input.roleId);
    await requireRecords(tx, teams, 'teamIds', input.teamIds);
    const members = await tx.db
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(scoped(tx, memberships), inArray(users.email, input.emails)));
    if (members.length) throw invalid('emails', `Already in this organization: ${members.map((m) => m.email).join(', ')}`);
    const waiting = await tx.db.select({ email: invites.email }).from(invites).where(and(open(tx), inArray(invites.email, input.emails)));
    if (waiting.length) throw invalid('emails', `Already invited: ${waiting.map((m) => m.email).join(', ')}. You can resend the invitation.`);

    const made = [];
    for (const email of input.emails) {
      const { token, columns } = fresh(tx);
      const [row] = await tx.db
        .insert(invites)
        .values({ ...columns, email, roleId: input.roleId, teamIds: input.teamIds, organizationId: tx.orgId, invitedBy: tx.userId, createdAt: tx.now() })
        .returning();
      await sendLink(tx, baseUrl, email, token);
      await recordActivity(tx, { subjectType: 'invite', subjectId: row!.id, verb: 'created' });
      made.push(row!);
    }
    return { items: await present(tx, made), total: made.length };
  });
}

async function lockInvite(ctx: Ctx, id: string) {
  const [row] = await ctx.db.select().from(invites).where(and(open(ctx), eq(invites.id, id))).for('update');
  if (!row) throw notFound();
  return row;
}

export async function resendInvite(ctx: Ctx, baseUrl: string, id: string): Promise<void> {
  requirePermission(ctx, 'people.manage');
  await inTx(ctx, async (tx) => {
    const row = await lockInvite(tx, id);
    await requireAssignableRole(tx, row.roleId);
    const { token, columns } = fresh(tx);
    await tx.db.update(invites).set(columns).where(eq(invites.id, id));
    await sendLink(tx, baseUrl, row.email, token);
    await recordActivity(tx, { subjectType: 'invite', subjectId: id, verb: 'resent' });
  });
}

export async function revokeInvite(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'people.manage');
  await inTx(ctx, async (tx) => {
    await lockInvite(tx, id);
    await tx.db.update(invites).set({ closedAt: tx.now() }).where(eq(invites.id, id));
    await recordActivity(tx, { subjectType: 'invite', subjectId: id, verb: 'revoked' });
  });
}

const gone = () => new AppError('not_found', 'This invitation has expired or was already used. Ask for a new one.');

/** What the person opening the link sees before joining. */
export async function readInvite(deps: { db: Db; clock: Clock }, token: string) {
  const [row] = await deps.db
    .select({ organization: organizations.name, email: invites.email })
    .from(invites)
    .innerJoin(organizations, eq(organizations.id, invites.organizationId))
    .where(and(eq(invites.tokenHash, hash(token)), isNull(invites.closedAt), gt(invites.expiresAt, deps.clock.now())));
  if (!row) throw gone();
  return { ...row, hasAccount: (await deps.db.$count(users, eq(users.email, row.email))) > 0 };
}

export async function joinByInvite(deps: { db: Db; clock: Clock }, token: string, input: z.output<typeof acceptInvite>): Promise<void> {
  const now = deps.clock.now();
  const [found] = await deps.db.select({ orgId: invites.organizationId }).from(invites).where(eq(invites.tokenHash, hash(token)));
  if (!found) throw gone();
  await deps.db.transaction(async (tx) => {
    await lockOrg(tx as Db, found.orgId);
    const [invite] = await tx
      .select()
      .from(invites)
      .where(and(eq(invites.tokenHash, hash(token)), isNull(invites.closedAt), gt(invites.expiresAt, now)))
      .for('update');
    if (!invite) throw gone();

    const [existing] = await tx.select().from(users).where(eq(users.email, invite.email));
    let userId = existing?.id;
    if (!userId) {
      if (!input.name) throw invalid('name', 'Enter your name.');
      if (!input.password) throw invalid('password', 'Choose a password.');
      userId = crypto.randomUUID();
      await tx.insert(users).values({ id: userId, name: input.name, email: invite.email, emailVerified: true });
      await tx.insert(accounts).values({
        id: crypto.randomUUID(),
        accountId: userId,
        providerId: 'credential',
        userId,
        password: await hashPassword(input.password),
      });
    }

    const { organizationId } = invite;
    const [role] = await tx.select().from(roles).where(and(eq(roles.id, invite.roleId), isNull(roles.deletedAt))).for('update');
    if (!role) throw gone();
    const [membership] = await tx
      .insert(memberships)
      .values({ organizationId, userId, roleId: role.id, status: 'active', createdAt: now })
      .returning();
    const live = invite.teamIds.length
      ? await tx
          .update(teams)
          .set({ version: sql`${teams.version} + 1` })
          .where(and(inArray(teams.id, invite.teamIds), isNull(teams.deletedAt)))
          .returning({ id: teams.id })
      : [];
    if (live.length) await tx.insert(teamMembers).values(live.map((team) => ({ organizationId, teamId: team.id, userId })));
    await tx.update(invites).set({ closedAt: now }).where(eq(invites.id, invite.id));
    await tx.insert(activity).values({ organizationId, subjectType: 'membership', subjectId: membership!.id, actorId: userId, verb: 'joined', createdAt: now });
  });
}

/** Who has never chosen a password, such as people brought over from a file. */
const withoutPassword = (userId: SQL | typeof users.id) =>
  sql`not exists (select 1 from ${accounts} where ${accounts.userId} = ${userId} and ${accounts.providerId} = 'credential')`;
export const signedUp = (userIds: string[], db: Db) =>
  userIds.length ? db.select({ id: accounts.userId }).from(accounts).where(and(inArray(accounts.userId, userIds), eq(accounts.providerId, 'credential'))).then((r) => new Set(r.map((a) => a.id))) : Promise.resolve(new Set<string>());

/** Emails each a link for choosing a password. Without ids, to everyone active here who has none yet. */
export async function sendSignInEmails(ctx: Ctx, baseUrl: string, ids?: string[]): Promise<{ sent: number }> {
  requirePermission(ctx, 'people.manage');
  return inTx(ctx, async (tx) => {
    const people = await tx.db
      .select({ id: users.id, email: users.email, signedUp: sql<boolean>`not ${withoutPassword(users.id)}` })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(scoped(tx, memberships), eq(memberships.status, 'active'), ids ? inArray(users.id, ids) : undefined));
    const waiting = people.filter((p) => !p.signedUp);
    if (ids?.length === 1 && people.length === 1 && !waiting.length) {
      throw new AppError('invalid', 'They have already chosen a password. They can use Forgot password on the sign-in page.');
    }
    const [org] = await tx.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, tx.orgId));
    for (const p of waiting) {
      // Only the newest link works. It is checked against the real time, not the app's clock.
      await tx.db.delete(verifications).where(and(eq(verifications.value, p.id), sql`${verifications.identifier} like 'reset-password:%'`));
      const token = randomBytes(24).toString('base64url');
      await tx.db.insert(verifications).values({ id: crypto.randomUUID(), identifier: `reset-password:${token}`, value: p.id, expiresAt: new Date(Date.now() + LIFETIME_MS) });
      await queueEmail(
        { db: tx.db, orgId: tx.orgId },
        {
          to: p.email,
          subject: `Choose your password for ${org!.name}`,
          text: `${org!.name} keeps its maintenance work here. To sign in, choose a password within 7 days:\n\n${baseUrl}/set-password?token=${token}\n\nYou sign in with this email address: ${p.email}`,
          sensitive: true,
        },
      );
    }
    return { sent: waiting.length };
  });
}
