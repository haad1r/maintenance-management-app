import { and, eq } from 'drizzle-orm';
import { type FoundCode, lookupCode } from '../../../shared/contracts/code';
import { scoped, type Ctx } from '../../core/context';
import { recordRefs } from '../../core/crud';
import { can } from '../../core/permissions';
import { notFound } from '../../core/records';
import type { Server } from '../../core/server';
import { assets } from '../../db/schema/assets';
import { codes } from '../../db/schema/links';
import { locations } from '../../db/schema/locations';
import { parts } from '../../db/schema/parts';

const TABLES = { location: locations, asset: assets, part: parts };

/** Says no more than that it is not found when this person may not see what it belongs to. */
async function lookUp(ctx: Ctx, code: string): Promise<FoundCode> {
  const [hit] = await ctx.db.select().from(codes).where(and(eq(codes.organizationId, ctx.orgId), eq(codes.code, code)));
  if (!hit || !can(ctx, `${hit.subjectType}.view`)) throw notFound();
  const t = TABLES[hit.subjectType] as typeof locations;
  const [record] = await ctx.db.select({ id: t.id, name: t.name }).from(t).where(and(scoped(ctx, t), eq(t.id, hit.subjectId)));
  if (!record) throw notFound();
  const [asset] = hit.subjectType === 'asset' ? await ctx.db.select({ locationId: assets.locationId }).from(assets).where(eq(assets.id, record.id)) : [];
  const place = asset?.locationId ? (await recordRefs(ctx, locations, [asset.locationId])).get(asset.locationId) : undefined;
  return { type: hit.subjectType, ...record, location: place ?? null };
}

export function codeRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/codes/lookup', withCtx((ctx, req) => lookUp(ctx, lookupCode.parse(req.query).code)));
}
