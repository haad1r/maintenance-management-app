import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createPart, Part, PartStock, updatePart } from '../../../shared/contracts/part';
import type { Page } from '../../../shared/filters';
import { needsRestock, sumOf } from '../../../shared/stock';
import { releaseCodes, setCode } from '../../core/codes';
import type { Ctx } from '../../core/context';
import { createRecord, deleteRecord, findRecord, recordRefs, requireRecords, updateRecord } from '../../core/crud';
import { linkedIds, linkedToFilter, setLinks } from '../../core/links';
import { arrayFilter, badFilter, type FilterBuilder, listQuery, type ListParams, type ListSpec, textFilter, yesOrNo } from '../../core/listing';
import { personRefs, teamRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { withinFilter } from '../../core/tree';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';
import { parts, partStock } from '../../db/schema/parts';
import { vendors } from '../../db/schema/vendors';
import { filesOf, linkFiles } from '../files/service';
import { moveStock } from './stock';

type Row = typeof parts.$inferSelect;
type Input = Omit<z.output<typeof updatePart>, 'version'>;

/** Parts kept in any place the inner filter matches; "not" means in none of them. */
const inStock = (inner: FilterBuilder): FilterBuilder => (f, ctx) => {
  const found = (op: 'in' | 'is_not_empty') => sql`exists (select 1 from ${partStock} where ${partStock.partId} = ${parts.id} and ${inner({ ...f, op }, ctx)})`;
  switch (f.op) {
    case 'in': return found('in');
    case 'not_in': return sql`not ${found('in')}`;
    case 'is_not_empty': return found('is_not_empty');
    case 'is_empty': return sql`not ${found('is_not_empty')}`;
    default: throw badFilter();
  }
};

export const spec: ListSpec<typeof parts> = {
  table: parts,
  searchable: [parts.name, parts.description, parts.code],
  filters: {
    needsRestock: yesOrNo(() => sql`exists (select 1 from ${partStock} where ${partStock.partId} = ${parts.id} and ${partStock.quantity} <= ${partStock.minimum})`),
    types: arrayFilter(parts.types),
    location: inStock(withinFilter(partStock.locationId, locations)),
    area: inStock(textFilter(partStock.area)),
    asset: linkedToFilter(parts.id, 'asset'),
    vendor: linkedToFilter(parts.id, 'vendor'),
    team: linkedToFilter(parts.id, 'team'),
  },
  sorts: {
    name: parts.name,
    quantity: sql`(select coalesce(sum(${partStock.quantity}), 0) from ${partStock} where ${partStock.partId} = ${parts.id})`,
    createdAt: parts.createdAt,
    updatedAt: parts.updatedAt,
  },
  defaultSort: 'name:asc',
};

async function stockOf(ctx: Ctx, ids: string[]): Promise<Map<string, PartStock[]>> {
  const rows = await ctx.db.select().from(partStock).where(and(eq(partStock.organizationId, ctx.orgId), inArray(partStock.partId, ids))).orderBy(asc(partStock.position));
  const places = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const result = new Map<string, PartStock[]>(ids.map((id) => [id, []]));
  for (const { partId, locationId, area, quantity, minimum, maximum } of rows) {
    result.get(partId)!.push({ location: places.get(locationId)!, area, quantity, minimum, maximum, needsRestock: needsRestock({ quantity, minimum }) });
  }
  return result;
}

async function present(ctx: Ctx, rows: Row[]): Promise<Part[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const stock = await stockOf(ctx, ids);
  const files = await filesOf(ctx, 'part', ids);
  const assetIds = await linkedIds(ctx, 'asset', ids);
  const teamIds = await linkedIds(ctx, 'team', ids);
  const vendorIds = await linkedIds(ctx, 'vendor', ids);
  const assetsById = await recordRefs(ctx, assets, [...assetIds.values()].flat());
  const teamsById = await teamRefs(ctx, [...teamIds.values()].flat());
  const vendorsById = await recordRefs(ctx, vendors, [...vendorIds.values()].flat());
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  return rows.map((r) => {
    const places = stock.get(r.id)!;
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      code: r.code,
      types: r.types,
      quantity: sumOf(places.map((p) => p.quantity)),
      needsRestock: places.some((p) => p.needsRestock),
      stock: places,
      unitCostCents: can(ctx, 'cost.view') ? r.unitCostCents : null,
      leadTimeDays: r.leadTimeDays,
      assets: assetIds.get(r.id)!.flatMap((id) => assetsById.get(id) ?? []),
      teams: teamIds.get(r.id)!.flatMap((id) => teamsById.get(id) ?? []),
      vendors: vendorIds.get(r.id)!.flatMap((id) => vendorsById.get(id) ?? []),
      ...files.get(r.id)!,
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, parts, id)]))[0]!;

const inWords = (places: PartStock[]) => places.map((p) => [p.location.name, p.area, p.minimum !== null && `minimum ${p.minimum}`, p.maximum !== null && `maximum ${p.maximum}`].filter(Boolean).join(', '));

/** Places and limits. Quantities are only taken for places that are new. */
async function setStock(tx: Ctx, partId: string, rows: Input['stock'], reason: 'initial' | 'adjusted'): Promise<Changes> {
  if (!rows) return {};
  const before = (await stockOf(tx, [partId])).get(partId)!;
  const had = new Map(before.map((p) => [p.location.id, p]));
  const left = before.filter((p) => !rows.some((r) => r.locationId === p.location.id));
  const full = left.find((p) => p.quantity !== 0);
  if (full) throw invalid('stock', `There are still ${full.quantity} at ${full.location.name}. Move or count them before removing this location.`);
  await requireRecords(tx, locations, 'stock', rows.map((r) => r.locationId), [...had.keys()]);
  if (left.length) await tx.db.delete(partStock).where(and(eq(partStock.partId, partId), notInArray(partStock.locationId, rows.map((r) => r.locationId))));
  for (const [position, { locationId, area, minimum, maximum, quantity }] of rows.entries()) {
    if (quantity !== undefined && had.has(locationId)) throw invalid(`stock.${position}.quantity`, 'Use Adjust to change how many are here.');
    const limits = { area, minimum, maximum, position };
    await tx.db.insert(partStock).values({ organizationId: tx.orgId, partId, locationId, ...limits }).onConflictDoUpdate({ target: [partStock.partId, partStock.locationId], set: limits });
    if (quantity) await moveStock(tx, { partId, locationId, change: quantity, reason });
  }
  const [from, to] = [inWords(before), inWords((await stockOf(tx, [partId])).get(partId)!)];
  return JSON.stringify(from) === JSON.stringify(to) ? {} : { stock: { from, to } };
}

async function saveRelated(tx: Ctx, id: string, input: Input, reason: 'initial' | 'adjusted'): Promise<Changes> {
  await setCode(tx, 'part', id, input.code);
  return {
    ...(await setStock(tx, id, input.stock, reason)),
    ...(await setLinks(tx, 'part', id, 'asset', 'assetIds', input.assetIds)),
    ...(await setLinks(tx, 'part', id, 'team', 'teamIds', input.teamIds)),
    ...(await setLinks(tx, 'part', id, 'vendor', 'vendorIds', input.vendorIds)),
    ...(await linkFiles(tx, 'part', id, input)),
  };
}

const columns = ({ stock, assetIds, teamIds, vendorIds, pictures, files, ...rest }: Input) => rest;

/** Those who cannot see a cost would overwrite it without knowing. */
const checkCost = (ctx: Ctx, input: Input) => void (input.unitCostCents !== undefined && requirePermission(ctx, 'cost.view'));

export async function listParts(ctx: Ctx, params: ListParams): Promise<Page<Part>> {
  requirePermission(ctx, 'part.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getPart(ctx: Ctx, id: string): Promise<Part> {
  requirePermission(ctx, 'part.view');
  return fresh(ctx, id);
}

export async function addPart(ctx: Ctx, input: z.output<typeof createPart>): Promise<Part> {
  checkCost(ctx, input);
  const row = await createRecord(ctx, 'part', parts, { types: [], ...columns(input) }, async () => {}, (tx, made) => saveRelated(tx, made.id, input, 'initial'));
  return fresh(ctx, row.id);
}

export async function changePart(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updatePart>): Promise<Part> {
  checkCost(ctx, input);
  await updateRecord(ctx, 'part', parts, id, version, columns(input), (tx) => saveRelated(tx, id, input, 'adjusted'));
  return fresh(ctx, id);
}

export const removePart = (ctx: Ctx, id: string) => deleteRecord(ctx, 'part', parts, id, (tx) => releaseCodes(tx, [id]));
