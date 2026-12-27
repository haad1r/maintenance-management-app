import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { ROLE_PRESETS, type RolePreset } from '../../../shared/permissions';
import type { Db } from '../../db/client';
import { users, verifications } from '../../db/schema/auth';
import { memberships, organizations } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';

export interface SetupInput {
  org: string;
  name: string;
  email: string;
}

/** Creates an organization, its three built-in roles and its first Administrator. */
export async function createOrganization(db: Db, input: SetupInput, now: Date) {
  return db.transaction(async (tx) => {
    const [org] = await tx.insert(organizations).values({ name: input.org, createdAt: now }).returning();
    const organizationId = org!.id;
    const made = await tx
      .insert(roles)
      .values(
        (Object.keys(ROLE_PRESETS) as RolePreset[]).map((preset) => ({
          organizationId,
          preset,
          name: ROLE_PRESETS[preset].name,
          description: ROLE_PRESETS[preset].description,
          permissions: [],
        })),
      )
      .returning();
    const userId = crypto.randomUUID();
    await tx.insert(users).values({ id: userId, name: input.name, email: input.email.trim().toLowerCase(), emailVerified: true });
    const [membership] = await tx
      .insert(memberships)
      .values({ organizationId, userId, roleId: made.find((r) => r.preset === 'administrator')!.id, status: 'active', createdAt: now })
      .returning();
    return { organizationId, userId, membershipId: membership!.id };
  });
}

/** Returns a link the first Administrator uses to choose a password. */
export async function setupFirstOrganization(db: Db, input: SetupInput, opts: { baseUrl: string; now: Date }): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`lock table organizations in exclusive mode`);
    if ((await tx.$count(organizations)) > 0) throw new Error('This app is already set up.');
    const { userId } = await createOrganization(tx as Db, input, opts.now);
    const token = randomBytes(24).toString('base64url');
    await tx.insert(verifications).values({
      id: crypto.randomUUID(),
      identifier: `reset-password:${token}`,
      value: userId,
      expiresAt: new Date(Date.now() + 24 * 3600_000),
    });
    return `${opts.baseUrl}/set-password?token=${token}`;
  });
}
