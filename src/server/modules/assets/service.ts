import { and, desc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import {
  ASSET_STATUSES,
  CRITICALITIES,
  DOWNTIME_TYPES,
  type Asset,
  type AssetStatusEvent,
  type createAsset,
  type setAssetStatus,
  type updateAsset,
} from '../../../shared/contracts/asset';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { releaseCodes, setCode } from '../../core/codes';
import { inTx, scoped, type Ctx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, updateRecord } from '../../core/crud';
import { linkedFrom, linkedFromFilter, linkedIds, linkedToFilter, setLinkedFrom, setLinks } from '../../core/links';
import { arrayFilter, listQuery, textFilter, uuidFilter, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs, teamRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { diff } from '../../core/records';
import { assertNoCycle, settleChildren, Tree, withinFilter } from '../../core/tree';
import type { Changes } from '../../db/schema/activity';
import { assets, assetStatusEvents } from '../../db/schema/assets';
import { customers } from '../../db/schema/customers';
import { locations } from '../../db/schema/locations';
import { parts } from '../../db/schema/parts';
import { vendors } from '../../db/schema/vendors';
import { changeOwner } from '../customers/owner';
import { filesOf, linkFiles } from '../files/service';

type Row = typeof assets.$inferSelect;
type Input = Omit<z.output<typeof updateAsset>, 'version'>;

export const spec: ListSpec<typeof assets> = {
  table: assets,
  searchable: [assets.name, assets.description, assets.manufacturer, assets.model, assets.serialNumber, assets.code],
  filters: {
    criticality: textFilter(assets.criticality, CRITICALITIES),
    status: textFilter(assets.status, ASSET_STATUSES),
    downtimeType: textFilter(assets.downtimeType, DOWNTIME_TYPES),
    downtimeReason: textFilter(assets.downtimeReason),
    types: arrayFilter(assets.types),
    asset: uuidFilter(assets.id),
    parent: uuidFilter(assets.parentId),
    location: withinFilter(assets.locationId, locations),
    manufacturer: textFilter(assets.manufacturer),
    team: linkedToFilter(assets.id, 'team'),
    vendor: linkedToFilter(assets.id, 'vendor'),
    customer: uuidFilter(assets.customerId),
    part: linkedFromFilter(assets.id, 'part'),
  },
  sorts: { name: assets.name, createdAt: assets.createdAt, updatedAt: assets.updatedAt },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: Row[]): Promise<Asset[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const tree = await Tree.load(ctx, assets);
  const files = await filesOf(ctx, 'asset', ids);
  const teamIds = await linkedIds(ctx, 'team', ids);
  const vendorIds = await linkedIds(ctx, 'vendor', ids);
  const partsOf = await linkedFrom(ctx, 'part', parts, ids);
  const teamsById = await teamRefs(ctx, [...teamIds.values()].flat());
  const vendorsById = await recordRefs(ctx, vendors, [...vendorIds.values()].flat());
  const locationsById = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const owners = await recordRefs(ctx, customers, rows.map((r) => r.customerId));
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  return rows.map((r) => {
    const path = tree.path(r.id);
    return {
      id: r.id,
      name: r.name,
      types: r.types,
      status: { status: r.status, downtimeType: r.downtimeType, reason: r.downtimeReason },
      criticality: r.criticality,
      description: r.description,
      year: r.year,
      manufacturer: r.manufacturer,
      model: r.model,
      serialNumber: r.serialNumber,
      code: r.code,
      location: locationsById.get(r.locationId ?? '') ?? null,
      parent: path.at(-1) ?? null,
      path,
      childCount: tree.children(r.id).length,
      teams: teamIds.get(r.id)!.flatMap((id) => teamsById.get(id) ?? []),
      vendors: vendorIds.get(r.id)!.flatMap((id) => vendorsById.get(id) ?? []),
      customer: owners.get(r.customerId ?? '') ?? null,
      parts: partsOf.get(r.id)!,
      ...files.get(r.id)!,
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, assets, id)]))[0]!;

const references = async (ctx: Ctx, before: Pick<Row, 'parentId' | 'locationId' | 'customerId'>, input: Input): Promise<Changes> => ({
  ...(await changeReference(ctx, assets, 'parentId', before.parentId, input.parentId)),
  ...(await changeReference(ctx, locations, 'locationId', before.locationId, input.locationId)),
  ...(await changeOwner(ctx, before.customerId, input.customerId)),
});

async function saveRelated(ctx: Ctx, id: string, input: Input): Promise<Changes> {
  await assertNoCycle(ctx, assets, id, input.parentId);
  await setCode(ctx, 'asset', id, input.code);
  return {
    ...(await setLinks(ctx, 'asset', id, 'team', 'teamIds', input.teamIds)),
    ...(await setLinks(ctx, 'asset', id, 'vendor', 'vendorIds', input.vendorIds)),
    ...(await setLinkedFrom(ctx, 'part', parts, 'asset', id, 'partIds', input.partIds)),
    ...(await linkFiles(ctx, 'asset', id, input)),
  };
}

const columns = ({ teamIds, vendorIds, partIds, pictures, files, ...rest }: Input) => rest;

export async function listAssets(ctx: Ctx, params: ListParams): Promise<Page<Asset>> {
  requirePermission(ctx, 'asset.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getAsset(ctx: Ctx, id: string): Promise<Asset> {
  requirePermission(ctx, 'asset.view');
  return fresh(ctx, id);
}

export async function addAsset(ctx: Ctx, input: z.output<typeof createAsset>): Promise<Asset> {
  const row = await createRecord(
    ctx,
    'asset',
    assets,
    { types: [], ...columns(input) },
    (tx) => references(tx, { parentId: null, locationId: null, customerId: null }, input),
    async (tx, made) => {
      await saveRelated(tx, made.id, input);
      await tx.db.insert(assetStatusEvents).values({ organizationId: tx.orgId, assetId: made.id, status: 'online', at: tx.now(), by: tx.userId });
    },
  );
  return fresh(ctx, row.id);
}

export async function changeAsset(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateAsset>): Promise<Asset> {
  await updateRecord(ctx, 'asset', assets, id, version, columns(input), async (tx, before) => ({
    ...(await references(tx, before, input)),
    ...(await saveRelated(tx, id, input)),
  }));
  return fresh(ctx, id);
}

export const removeAsset = (ctx: Ctx, id: string, children?: 'reparent' | 'delete') =>
  deleteRecord(ctx, 'asset', assets, id, async (tx, row) => {
    const alsoDeleted = await settleChildren(tx, 'asset', assets, row, children);
    await releaseCodes(tx, [id, ...alsoDeleted]);
  });

/** Does not touch the version: someone editing the asset's details should not be interrupted by it. */
export async function changeAssetStatus(ctx: Ctx, id: string, input: z.output<typeof setAssetStatus>): Promise<Asset> {
  requirePermission(ctx, 'asset.change_status');
  await inTx(ctx, async (tx) => {
    const before = await findRecord(tx, assets, id, true);
    const patch = { status: input.status, downtimeType: input.downtimeType, downtimeReason: input.reason };
    const changes = diff<object>(before, patch);
    if (Object.keys(changes).length === 0) return;
    await tx.db.update(assets).set(patch).where(eq(assets.id, id));
    await tx.db.insert(assetStatusEvents).values({ ...input, organizationId: tx.orgId, assetId: id, at: tx.now(), by: tx.userId || null });
    await recordActivity(tx, { subjectType: 'asset', subjectId: id, verb: 'status_changed', changes });
  });
  return fresh(ctx, id);
}

export async function assetStatusHistory(ctx: Ctx, id: string, params: Pick<ListParams, 'limit' | 'offset'>): Promise<Page<AssetStatusEvent>> {
  requirePermission(ctx, 'asset.view');
  await findRecord(ctx, assets, id);
  const where = and(scoped(ctx, assetStatusEvents), eq(assetStatusEvents.assetId, id));
  const rows = await ctx.db.select().from(assetStatusEvents).where(where).orderBy(desc(assetStatusEvents.id)).limit(params.limit).offset(params.offset);
  const people = await personRefs(ctx, rows.map((r) => r.by));
  return {
    items: rows.map((r) => ({
      id: String(r.id),
      status: r.status,
      downtimeType: r.downtimeType,
      reason: r.reason,
      note: r.note,
      at: r.at,
      by: people.get(r.by ?? '') ?? null,
    })),
    total: await ctx.db.$count(assetStatusEvents, where),
  };
}
