import { asc, eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import type { z } from 'zod';
import { portalPath, type createPortal, type Portal, type updatePortal } from '../../../shared/contracts/portal';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { changeReference, findRecord, recordRefs } from '../../core/crud';
import { requirePermission } from '../../core/permissions';
import { diff, stale } from '../../core/records';
import { newToken } from '../../core/token';
import { customers } from '../../db/schema/customers';
import { locations } from '../../db/schema/locations';
import { portals } from '../../db/schema/portals';

type Row = typeof portals.$inferSelect;

async function present(ctx: Ctx, rows: Row[]): Promise<Portal[]> {
  const places = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const owners = await recordRefs(ctx, customers, rows.map((r) => r.customerId));
  return rows.map(({ organizationId, createdBy, deletedAt, locationId, customerId, ...r }) => ({ ...r, location: places.get(locationId ?? '') ?? null, customer: owners.get(customerId ?? '') ?? null }));
}

export async function listPortals(ctx: Ctx): Promise<Page<Portal>> {
  requirePermission(ctx, 'portal.manage');
  const rows = await ctx.db.select().from(portals).where(scoped(ctx, portals)).orderBy(asc(portals.name), asc(portals.id));
  return { items: await present(ctx, rows), total: rows.length };
}

export async function getPortal(ctx: Ctx, id: string): Promise<Portal> {
  requirePermission(ctx, 'portal.manage');
  return (await present(ctx, [await findRecord(ctx, portals, id)]))[0]!;
}

export async function addPortal(ctx: Ctx, input: z.output<typeof createPortal>): Promise<Portal> {
  requirePermission(ctx, 'portal.manage');
  const id = await inTx(ctx, async (tx) => {
    await changeReference(tx, locations, 'locationId', null, input.locationId);
    await changeReference(tx, customers, 'customerId', null, input.customerId);
    const now = tx.now();
    const [row] = await tx.db.insert(portals).values({ ...input, token: newToken(), organizationId: tx.orgId, createdBy: tx.userId, createdAt: now, updatedAt: now }).returning();
    await recordActivity(tx, { subjectType: 'portal', subjectId: row!.id, verb: 'created' });
    return row!.id;
  });
  return getPortal(ctx, id);
}

export async function changePortal(ctx: Ctx, id: string, { version, locationId, customerId, ...input }: z.output<typeof updatePortal>): Promise<Portal> {
  requirePermission(ctx, 'portal.manage');
  await inTx(ctx, async (tx) => {
    const before = await findRecord(tx, portals, id, true);
    if (before.version !== version) throw stale();
    const changes = { ...diff<object>(before, input), ...(await changeReference(tx, locations, 'locationId', before.locationId, locationId)), ...(await changeReference(tx, customers, 'customerId', before.customerId, customerId)) };
    if (!Object.keys(changes).length) return;
    await tx.db.update(portals).set({ ...input, locationId, customerId, version: version + 1, updatedAt: tx.now() }).where(eq(portals.id, id));
    await recordActivity(tx, { subjectType: 'portal', subjectId: id, verb: 'updated', changes });
  });
  return getPortal(ctx, id);
}

/** The old address stops working at once. */
export async function replaceLink(ctx: Ctx, id: string): Promise<Portal> {
  requirePermission(ctx, 'portal.manage');
  await inTx(ctx, async (tx) => {
    await findRecord(tx, portals, id, true);
    await tx.db.update(portals).set({ token: newToken() }).where(eq(portals.id, id));
    await recordActivity(tx, { subjectType: 'portal', subjectId: id, verb: 'link_replaced' });
  });
  return getPortal(ctx, id);
}

export async function removePortal(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'portal.manage');
  await inTx(ctx, async (tx) => {
    await findRecord(tx, portals, id, true);
    await tx.db.update(portals).set({ deletedAt: tx.now() }).where(eq(portals.id, id));
    await recordActivity(tx, { subjectType: 'portal', subjectId: id, verb: 'deleted' });
  });
}

export async function portalQr(ctx: Ctx, baseUrl: string, id: string): Promise<string> {
  const { token } = await getPortal(ctx, id);
  return QRCode.toString(baseUrl + portalPath(token), { type: 'svg', margin: 2 });
}
