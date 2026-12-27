import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { updateOrg } from '../../../shared/contracts/org';
import type { ApprovalRule } from '../../../shared/purchasing';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { requireActivePeople } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { diff, stale } from '../../core/records';
import type { Server } from '../../core/server';
import { sessions } from '../../db/schema/auth';
import { memberships, organizations } from '../../db/schema/org';
import { requireFiles } from '../files/service';

async function findOrg(ctx: Ctx, lock = false) {
  const query = ctx.db.select().from(organizations).where(eq(organizations.id, ctx.orgId));
  const [row] = await (lock ? query.for('update') : query);
  return row!;
}

/** The approval rules say amounts and who decides, so only those who set them see them. */
export const presentOrg = (ctx: Ctx, { logoFileId, approvalRules, ...org }: typeof organizations.$inferSelect) => ({
  ...org,
  ...(can(ctx, 'org.manage') ? { approvalRules } : {}),
  logoUrl: logoFileId ? `/api/v1/files/${logoFileId}/thumbnail` : null,
});

export function orgRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/org', withCtx(async (ctx) => presentOrg(ctx, await findOrg(ctx))));
  app.patch('/api/v1/org', withCtx(async (ctx, req) => {
    requirePermission(ctx, 'org.manage');
    const { version, ...patch } = updateOrg.parse(req.body);
    return inTx(ctx, async (tx) => {
      const before = await findOrg(tx, true);
      if (before.version !== version) throw stale();
      const named = (rules: ApprovalRule[]) => rules.flatMap((r) => (r.approve === 'automatic' ? [] : r.approve.userIds));
      if (patch.approvalRules) await requireActivePeople(tx, 'approvalRules', named(patch.approvalRules), named(before.approvalRules));
      const [row] = await tx.db.update(organizations).set({ ...patch, version: version + 1 }).where(eq(organizations.id, tx.orgId)).returning();
      // Counting starts now, not when they were last counted.
      if (patch.idleMinutes && !before.idleMinutes) await tx.db.update(sessions).set({ lastUsedAt: null }).where(inArray(sessions.userId, tx.db.select({ id: memberships.userId }).from(memberships).where(eq(memberships.organizationId, tx.orgId))));
      await recordActivity(tx, { subjectType: 'organization', subjectId: tx.orgId, verb: 'updated', changes: diff(before, patch) });
      return presentOrg(ctx, row!);
    });
  }));
  app.put('/api/v1/org/logo', withCtx(async (ctx, req) => {
    requirePermission(ctx, 'org.manage');
    const { fileId } = z.object({ fileId: z.uuid().nullable() }).parse(req.body);
    return inTx(ctx, async (tx) => {
      if (fileId) await requireFiles(tx, 'fileId', [fileId], true);
      const [row] = await tx.db.update(organizations).set({ logoFileId: fileId }).where(eq(organizations.id, tx.orgId)).returning();
      await recordActivity(tx, { subjectType: 'organization', subjectId: tx.orgId, verb: 'logo_changed' });
      return presentOrg(ctx, row!);
    });
  }));
}
