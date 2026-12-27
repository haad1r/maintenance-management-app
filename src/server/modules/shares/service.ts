import { and, eq, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import type { saveShare, Share } from '../../../shared/contracts/share';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { findRecord } from '../../core/crud';
import { requireOwnOrAny, requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { newToken } from '../../core/token';
import { shares } from '../../db/schema/shares';
import { workorders } from '../../db/schema/workorders';
import { wallClock } from '../workorders/dates';

type Row = typeof shares.$inferSelect;

const present = (ctx: Ctx, s: Row): Share => ({
  token: s.token,
  canUpdate: s.canUpdate,
  expiresOn: s.expiresOn,
  expired: s.expiresOn !== null && s.expiresOn < wallClock(ctx.now(), ctx.timeZone).date,
  createdAt: s.createdAt,
});

/** The link lets people in, so only those who could make it get to see it. */
async function current(ctx: Ctx, workorderId: string): Promise<Row | undefined> {
  requirePermission(ctx, 'workorder.view');
  requireOwnOrAny(ctx, 'workorder', 'edit', (await findRecord(ctx, workorders, workorderId)).createdBy);
  const [row] = await ctx.db.select().from(shares).where(and(eq(shares.organizationId, ctx.orgId), eq(shares.workorderId, workorderId), isNull(shares.endedAt)));
  return row;
}

export async function getShare(ctx: Ctx, workorderId: string): Promise<{ share: Share | null }> {
  const row = await current(ctx, workorderId);
  return { share: row ? present(ctx, row) : null };
}

export async function putShare(ctx: Ctx, workorderId: string, input: z.output<typeof saveShare>): Promise<{ share: Share }> {
  return inTx(ctx, async (tx) => {
    const before = await current(tx, workorderId);
    if (input.expiresOn && input.expiresOn < wallClock(tx.now(), tx.timeZone).date) throw invalid('expiresOn', 'Choose today or a later day.');
    const about = { subjectType: 'workorder' as const, subjectId: workorderId };
    if (!before) {
      const [made] = await tx.db.insert(shares).values({ ...input, id: crypto.randomUUID(), token: newToken(), organizationId: tx.orgId, workorderId, createdBy: tx.userId, createdAt: tx.now() }).returning();
      await recordActivity(tx, { ...about, verb: 'shared' });
      return { share: present(tx, made!) };
    }
    if (before.canUpdate === input.canUpdate && before.expiresOn === input.expiresOn) return { share: present(tx, before) };
    const [saved] = await tx.db.update(shares).set(input).where(eq(shares.id, before.id)).returning();
    await recordActivity(tx, { ...about, verb: 'share_changed' });
    return { share: present(tx, saved!) };
  });
}

export async function endShare(ctx: Ctx, workorderId: string): Promise<void> {
  await inTx(ctx, async (tx) => {
    const row = await current(tx, workorderId);
    if (!row) return;
    await tx.db.update(shares).set({ endedAt: tx.now() }).where(eq(shares.id, row.id));
    await recordActivity(tx, { subjectType: 'workorder', subjectId: workorderId, verb: 'unshared' });
  });
}
