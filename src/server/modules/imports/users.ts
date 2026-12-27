import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Ctx } from '../../core/context';
import { users } from '../../db/schema/auth';
import { invites } from '../../db/schema/invites';
import { memberships } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';
import { teamMembers, teams } from '../../db/schema/teams';
import { rolePermissions } from '../roles/service';
import { Mentioned } from './names';
import { entryOf, inChunks, saveEntries, touch, type Entry } from './save';
import type { Line, Sheet } from './sheet';
import { plain } from './values';

const isEmail = (text: string) => z.email().safeParse(text).success;

/** People are added active, without a password and without being told. */
export async function readUsers(tx: Ctx, sheet: Sheet): Promise<() => Promise<string[]>> {
  const members = await tx.db.select({ m: memberships, name: users.name, email: users.email }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.organizationId, tx.orgId));
  const byId = new Map(members.flatMap((r) => (r.m.externalId ? [[r.m.externalId, r] as const] : [])));
  const byEmail = new Map(members.map((r) => [r.email, r]));
  const allRoles = await tx.db.select().from(roles).where(and(eq(roles.organizationId, tx.orgId), isNull(roles.deletedAt)));
  const roleNames = new Map(allRoles.map((r) => [plain(r.name), r]));
  const lowest = allRoles.find((r) => r.preset === 'requester')!;
  const mentioned = await Mentioned.load(tx, 'team');
  const inTeams = new Map<string, string[]>();
  for (const t of await tx.db.select().from(teamMembers).where(eq(teamMembers.organizationId, tx.orgId))) {
    const list = inTeams.get(t.userId);
    if (list) list.push(t.teamId);
    else inTeams.set(t.userId, [t.teamId]);
  }
  const emails = sheet.lines.flatMap((l) => l.get('email')?.toLowerCase() ?? []);
  const elsewhere = new Set<string>();
  await inChunks([...new Set(emails)].filter((e) => !byEmail.has(e)), async (some) => {
    for (const u of await tx.db.select({ email: users.email }).from(users).where(inArray(users.email, some))) elsewhere.add(u.email);
  });

  const roleFor = (line: Line, name: string) => {
    const text = line.get('role');
    const named = text ? roleNames.get(plain(text)) : undefined;
    const role = named ?? lowest;
    if (!named) line.warn(`${text ? `There is no role called “${text}”` : 'No role is given'}, so ${name} becomes ${role.name}.`);
    if (rolePermissions(role).some((p) => !tx.permissions.has(p))) line.problem(`You cannot give the role “${role.name}”, because it allows things that you may not do yourself.`);
    return role.id;
  };

  const accounts: (typeof users.$inferInsert)[] = [];
  const joining: (typeof teamMembers.$inferInsert)[] = [];
  const entries: Entry[] = [];
  const seen = new Map<string, Line>();
  for (const line of sheet.lines) {
    const externalId = line.text('externalId');
    const name = line.required('name', 100);
    const email = line.required('email', 254).toLowerCase();
    const rate = line.cents('hourlyRate');
    const wanted = mentioned.read(line, 'teams') ?? [];
    if (email && !isEmail(email)) line.problem(`“${email}” is not an email address.`);
    const known = (externalId ? byId.get(externalId) : undefined) ?? byEmail.get(email);
    const keys = [known && `known ${known.m.id}`, email && `email ${email}`, externalId && `id ${externalId}`].filter((k) => !!k) as string[];
    const twin = keys.map((k) => seen.get(k)).find((l) => l);
    if (twin) {
      line.problem(`This is the same person as on line ${twin.at}.`);
      continue;
    }
    for (const k of keys) seen.set(k, line);
    if (known?.m.status === 'deactivated') {
      line.warn(`${known.name} was deactivated here, so this is left out.`);
      continue;
    }
    if (!known && elsewhere.has(email)) {
      line.warn(`${email} already has an account of their own, so this is left out. Invite them instead.`);
      continue;
    }
    if (known && externalId && known.m.externalId && known.m.externalId !== externalId) line.problem(`${email} is here already with the ID “${known.m.externalId}”.`);
    if (known && known.email !== email) line.warn(`${known.name} uses ${known.email} here, which stays as it is.`);

    const id = known?.m.id ?? crypto.randomUUID();
    const userId = known?.m.userId ?? crypto.randomUUID();
    const had = inTeams.get(userId) ?? [];
    const added = wanted.filter((t) => !had.includes(t));
    joining.push(...added.map((teamId) => ({ organizationId: tx.orgId, teamId, userId })));
    if (!known) accounts.push({ id: userId, name, email, emailVerified: false });
    const entry = entryOf(id, known?.m ?? null, { externalId, hourlyRateCents: rate, ...(known ? {} : { userId, roleId: roleFor(line, name), status: 'active' }) }, { extra: known && added.length ? { teamIds: { from: [], to: added.map(mentioned.name) } } : {} });
    // The history says that a rate changed, not what it is.
    if (entry.changes.hourlyRateCents) entry.changes.hourlyRateCents = { from: null, to: null };
    entries.push(entry);
  }
  return async () => {
    const now = tx.now();
    await inChunks(accounts, (some) => tx.db.insert(users).values(some.map((a) => ({ ...a, createdAt: now, updatedAt: now }))));
    await mentioned.save();
    await saveEntries(tx, sheet, 'membership', memberships as never, entries);
    await inChunks(joining, (some) => tx.db.insert(teamMembers).values(some));
    await touch(tx, teams, mentioned.existing(joining.map((j) => j.teamId)));
    // An open invitation could no longer be accepted.
    await inChunks(accounts.map((a) => a.email), (some) => tx.db.update(invites).set({ closedAt: now }).where(and(eq(invites.organizationId, tx.orgId), isNull(invites.closedAt), inArray(invites.email, some))));
    return [];
  };
}
