import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { MoveReason } from '../../../shared/contracts/part';
import { inWords } from '../../../shared/meters';
import { costOf } from '../../../shared/money';
import { scoped, type Ctx } from '../../core/context';
import { recordRefs } from '../../core/crud';
import { filterWhere } from '../../core/listing';
import { personRefs } from '../../core/people';
import { assets, assetStatusEvents } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';
import { meterReadings, meters } from '../../db/schema/meters';
import { parts, stockMoves } from '../../db/schema/parts';
import { purchaseOrders } from '../../db/schema/purchaseorders';
import { listAssets, spec as assetSpec } from '../assets/service';
import { listCustomers } from '../customers/service';
import { listLocations } from '../locations/service';
import { listMeters, spec as meterSpec } from '../meters/service';
import { listParts, spec as partSpec } from '../parts/service';
import { listVendors } from '../vendors/service';
import { type Ask, during, type Found, hours, listAsk, money, names, orderNumbers, said, spoken, stamp } from './write';

const COUNT = { n: sql<number>`count(*)::int` };

export async function exportAssets(ctx: Ctx, ask: Ask): Promise<Found> {
  const { items, total } = await listAssets(ctx, listAsk(ask, 'name:asc'));
  return {
    total,
    rows: items.map((a) => ({
      name: a.name,
      status: spoken(a.status.status),
      downtimeType: spoken(a.status.downtimeType),
      reason: a.status.reason,
      criticality: spoken(a.criticality),
      types: a.types.join(', '),
      location: a.location?.name ?? null,
      parent: a.parent?.name ?? null,
      description: said(a.description),
      manufacturer: said(a.manufacturer),
      model: said(a.model),
      serialNumber: said(a.serialNumber),
      year: a.year,
      code: a.code,
      teams: names(a.teams),
      vendors: names(a.vendors),
      customer: a.customer?.name ?? null,
      parts: names(a.parts),
      createdBy: a.createdBy?.name ?? null,
      createdAt: stamp(ctx, a.createdAt),
    })),
  };
}

export async function exportAssetStatus(ctx: Ctx, ask: Ask): Promise<Found> {
  const e = assetStatusEvents;
  const where = and(scoped(ctx, assets), eq(e.organizationId, ctx.orgId), during(ctx, e.at, ask), ...filterWhere(ctx, assetSpec.filters, ask.settings.filter));
  const until = sql<string | null>`(select later.at from ${e} as later where later.asset_id = ${assets.id} and later.id > ${e}.id order by later.id limit 1)`;
  const rows = await ctx.db.select({ e, asset: assets.name, until }).from(e).innerJoin(assets, eq(assets.id, e.assetId)).where(where).orderBy(desc(e.id)).limit(ask.limit);
  const [count] = await ctx.db.select(COUNT).from(e).innerJoin(assets, eq(assets.id, e.assetId)).where(where);
  const people = await personRefs(ctx, rows.map((r) => r.e.by));
  return {
    total: count!.n,
    rows: rows.map(({ e: r, asset, until: end }) => ({
      asset,
      status: spoken(r.status),
      downtimeType: spoken(r.downtimeType),
      reason: r.reason,
      from: stamp(ctx, r.at),
      until: stamp(ctx, end),
      hours: hours(((end ? new Date(end) : ctx.now()).getTime() - r.at.getTime()) / 60_000),
      note: said(r.note),
      by: people.get(r.by ?? '')?.name ?? null,
    })),
  };
}

export async function exportLocations(ctx: Ctx, ask: Ask): Promise<Found> {
  const { items, total } = await listLocations(ctx, listAsk(ask, 'name:asc'));
  return {
    total,
    rows: items.map((l) => ({
      name: l.name,
      within: said(l.path.map((p) => p.name).join(' / ')),
      address: said(l.address),
      description: said(l.description),
      code: l.code,
      teams: names(l.teams),
      vendors: names(l.vendors),
      customer: l.customer?.name ?? null,
      createdBy: l.createdBy?.name ?? null,
      createdAt: stamp(ctx, l.createdAt),
    })),
  };
}

export async function exportParts(ctx: Ctx, ask: Ask): Promise<Found> {
  const { items, total } = await listParts(ctx, listAsk(ask, 'name:asc'));
  return {
    total,
    rows: items.map((p) => {
      const minimums = p.stock.flatMap((s) => s.minimum ?? []);
      return {
        name: p.name,
        description: said(p.description),
        types: p.types.join(', '),
        code: p.code,
        quantity: p.quantity,
        minimum: minimums.length ? Math.round(minimums.reduce((a, b) => a + b, 0) * 1000) / 1000 : null,
        restock: p.needsRestock ? 'Yes' : 'No',
        stock: p.stock.map((s) => `${s.location.name}${s.area && ` (${s.area})`}: ${s.quantity}`).join('\n'),
        unitCost: money(p.unitCostCents),
        worth: p.unitCostCents === null ? null : money(costOf(p.quantity, p.unitCostCents)),
        leadTime: p.leadTimeDays,
        assets: names(p.assets),
        teams: names(p.teams),
        vendors: names(p.vendors),
        createdBy: p.createdBy?.name ?? null,
        createdAt: stamp(ctx, p.createdAt),
      };
    }),
  };
}

const MOVES: Record<MoveReason, string> = { initial: 'First entered', used: 'Used', returned: 'Put back', received: 'Received', adjusted: 'Counted', transferred: 'Moved' };

export async function exportMoves(ctx: Ctx, ask: Ask): Promise<Found> {
  const m = stockMoves;
  const where = and(scoped(ctx, parts), eq(m.organizationId, ctx.orgId), during(ctx, m.at, ask), ...filterWhere(ctx, partSpec.filters, ask.settings.filter));
  const rows = await ctx.db.select({ m, part: parts.name }).from(m).innerJoin(parts, eq(parts.id, m.partId)).where(where).orderBy(desc(m.id)).limit(ask.limit);
  const [count] = await ctx.db.select(COUNT).from(m).innerJoin(parts, eq(parts.id, m.partId)).where(where);
  const places = await recordRefs(ctx, locations, rows.map((r) => r.m.locationId));
  const people = await personRefs(ctx, rows.map((r) => r.m.by));
  const orders = await orderNumbers(ctx, rows.map((r) => r.m.workorderId));
  const cameWith = [...new Set(rows.flatMap((r) => r.m.purchaseOrderId ?? []))];
  const bought = cameWith.length ? await ctx.db.select({ id: purchaseOrders.id, number: purchaseOrders.number }).from(purchaseOrders).where(and(scoped(ctx, purchaseOrders), inArray(purchaseOrders.id, cameWith))) : [];
  const purchases = new Map(bought.map((p) => [p.id, `#${p.number}`]));
  return {
    total: count!.n,
    rows: rows.map(({ m: r, part }) => ({
      at: stamp(ctx, r.at),
      part,
      location: places.get(r.locationId)?.name ?? null,
      kind: MOVES[r.reason],
      change: r.change,
      after: r.after,
      order: orders.get(r.workorderId ?? '') ?? null,
      purchase: purchases.get(r.purchaseOrderId ?? '') ?? null,
      note: said(r.note),
      by: people.get(r.by ?? '')?.name ?? null,
    })),
  };
}

export async function exportMeters(ctx: Ctx, ask: Ask): Promise<Found> {
  const { items, total } = await listMeters(ctx, listAsk(ask, 'name:asc'));
  return {
    total,
    rows: items.map((m) => ({
      name: m.name,
      description: said(m.description),
      unit: m.unit,
      asset: m.asset?.name ?? null,
      location: m.location?.name ?? null,
      last: m.last?.value ?? null,
      lastAt: stamp(ctx, m.last?.at ?? null),
      frequency: m.frequency && inWords(m.frequency),
      nextDue: m.nextDue,
      createdBy: m.createdBy?.name ?? null,
      createdAt: stamp(ctx, m.createdAt),
    })),
  };
}

export async function exportReadings(ctx: Ctx, ask: Ask): Promise<Found> {
  const r = meterReadings;
  const where = and(scoped(ctx, meters), scoped(ctx, r), during(ctx, r.at, ask), ...filterWhere(ctx, meterSpec.filters, ask.settings.filter));
  const rows = await ctx.db.select({ r, m: meters }).from(r).innerJoin(meters, eq(meters.id, r.meterId)).where(where).orderBy(desc(r.at), desc(r.seq)).limit(ask.limit);
  const [count] = await ctx.db.select(COUNT).from(r).innerJoin(meters, eq(meters.id, r.meterId)).where(where);
  const things = await recordRefs(ctx, assets, rows.map((x) => x.m.assetId));
  const places = await recordRefs(ctx, locations, rows.map((x) => x.m.locationId));
  const people = await personRefs(ctx, rows.map((x) => x.r.by));
  const orders = await orderNumbers(ctx, rows.map((x) => x.r.workorderId));
  return {
    total: count!.n,
    rows: rows.map(({ r: x, m }) => ({
      at: stamp(ctx, x.at),
      meter: m.name,
      value: x.value,
      unit: m.unit,
      asset: things.get(m.assetId ?? '')?.name ?? null,
      location: places.get(m.locationId ?? '')?.name ?? null,
      order: orders.get(x.workorderId ?? '') ?? null,
      note: said(x.note),
      by: people.get(x.by ?? '')?.name ?? null,
    })),
  };
}

export async function exportVendors(ctx: Ctx, ask: Ask): Promise<Found> {
  const { items, total } = await listVendors(ctx, listAsk(ask, 'name:asc'));
  return {
    total,
    rows: items.map((v) => ({
      name: v.name,
      types: v.types.join(', '),
      description: said(v.description),
      contacts: v.contacts.map((c) => [c.name, c.role, c.email, c.phone].filter(Boolean).join(', ')).join('\n'),
      locations: names(v.locations),
      assets: names(v.assets),
      parts: names(v.parts),
      createdBy: v.createdBy?.name ?? null,
      createdAt: stamp(ctx, v.createdAt),
    })),
  };
}

export async function exportCustomers(ctx: Ctx, ask: Ask): Promise<Found> {
  const { items, total } = await listCustomers(ctx, listAsk(ask, 'name:asc'));
  return {
    total,
    rows: items.map((c) => ({
      name: c.name,
      notes: said(c.notes),
      contacts: c.contacts.map((p) => [p.name, p.role, p.email, p.phone].filter(Boolean).join(', ')).join('\n'),
      locations: names(c.locations),
      assets: names(c.assets),
      createdBy: c.createdBy?.name ?? null,
      createdAt: stamp(ctx, c.createdAt),
    })),
  };
}
