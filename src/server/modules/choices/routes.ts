import { and, isNotNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Permission } from '../../../shared/permissions';
import { scoped } from '../../core/context';
import { requirePermission } from '../../core/permissions';
import type { Server } from '../../core/server';
import { assets } from '../../db/schema/assets';
import { meters } from '../../db/schema/meters';
import { parts, partStock } from '../../db/schema/parts';
import { vendors } from '../../db/schema/vendors';

const kind = z.enum(['asset_types', 'vendor_types', 'manufacturers', 'downtime_reasons', 'part_types', 'part_areas', 'meter_units']);

/** Values people typed before, so the same thing is not spelled two ways. */
export function choiceRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/choices/:kind', withCtx(async (ctx, req) => {
    const params = z.object({ kind }).parse(req.params);
    const { table, permission } = {
      asset_types: { table: assets, permission: 'asset.view' },
      vendor_types: { table: vendors, permission: 'vendor.view' },
      manufacturers: { table: assets, permission: 'asset.view' },
      downtime_reasons: { table: assets, permission: 'asset.view' },
      part_types: { table: parts, permission: 'part.view' },
      part_areas: { table: partStock, permission: 'part.view' },
      meter_units: { table: meters, permission: 'meter.view' },
    }[params.kind] as { table: typeof assets; permission: Permission };
    requirePermission(ctx, permission);
    const value = {
      asset_types: sql<string>`unnest(${assets.types})`,
      vendor_types: sql<string>`unnest(${vendors.types})`,
      manufacturers: sql<string>`${assets.manufacturer}`,
      downtime_reasons: sql<string>`${assets.downtimeReason}`,
      part_types: sql<string>`unnest(${parts.types})`,
      part_areas: sql<string>`${partStock.area}`,
      meter_units: sql<string>`${meters.unit}`,
    }[params.kind];
    const used = ctx.db.selectDistinct({ value: value.as('value') }).from(table).where(scoped(ctx, table)).as('used');
    const rows = await ctx.db
      .select()
      .from(used)
      .where(and(isNotNull(used.value), ne(used.value, '')))
      .orderBy(sql`lower(${used.value})`)
      .limit(500);
    return { items: rows.map((r) => r.value) };
  }));
}
