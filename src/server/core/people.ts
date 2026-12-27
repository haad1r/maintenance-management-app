import { and, eq, inArray } from 'drizzle-orm';
import type { PersonRef, TeamRef } from '../../shared/contracts/people';
import { users } from '../db/schema/auth';
import { memberships } from '../db/schema/org';
import { teams } from '../db/schema/teams';
import { scoped, type Ctx } from './context';
import { invalid } from './records';

export const avatarUrl = (image: string | null) => (image ? `/api/v1/files/${image}/thumbnail` : null);

/** Names for showing on records, including people who have since been deactivated. */
export async function personRefs(ctx: Ctx, ids: (string | null)[]): Promise<Map<string, PersonRef>> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  if (!wanted.length) return new Map();
  const rows = await ctx.db
    .select({ id: users.id, name: users.name, image: users.image, status: memberships.status })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(scoped(ctx, memberships), inArray(memberships.userId, wanted)));
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, avatarUrl: avatarUrl(r.image), active: r.status === 'active' }]));
}

/** Refuses anyone who is not an active member, unless they were already on the record. */
export async function requireActivePeople(ctx: Ctx, field: string, ids: string[], already: string[] = []): Promise<void> {
  const added = ids.filter((id) => !already.includes(id));
  const refs = await personRefs(ctx, added);
  if (added.some((id) => !refs.get(id)?.active)) throw invalid(field, 'Choose people who are active in this organization.');
}

export async function teamRefs(ctx: Ctx, ids: string[]): Promise<Map<string, TeamRef>> {
  if (!ids.length) return new Map();
  const rows = await ctx.db
    .select({ id: teams.id, name: teams.name, colour: teams.colour })
    .from(teams)
    .where(and(eq(teams.organizationId, ctx.orgId), inArray(teams.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, r]));
}
