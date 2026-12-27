import { inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createLocation, Location, updateLocation } from '../../../shared/contracts/location';
import type { Page } from '../../../shared/filters';
import { releaseCodes, setCode } from '../../core/codes';
import type { Ctx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, updateRecord } from '../../core/crud';
import { linkedIds, linkedToFilter, setLinks } from '../../core/links';
import { linkFilter, listQuery, uuidFilter, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs, teamRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { assertNoCycle, settleChildren, Tree } from '../../core/tree';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { customers } from '../../db/schema/customers';
import { locations } from '../../db/schema/locations';
import { vendors } from '../../db/schema/vendors';
import { changeOwner } from '../customers/owner';
import { filesOf, linkFiles } from '../files/service';
import { leaveLocations } from '../parts/stock';

type Row = typeof locations.$inferSelect;
type Input = Omit<z.output<typeof updateLocation>, 'version'>;

export const spec: ListSpec<typeof locations> = {
  table: locations,
  searchable: [locations.name, locations.address, locations.description, locations.code],
  filters: {
    parent: uuidFilter(locations.parentId),
    team: linkedToFilter(locations.id, 'team'),
    vendor: linkedToFilter(locations.id, 'vendor'),
    customer: uuidFilter(locations.customerId),
    asset: linkFilter((ids) => sql`exists (select 1 from ${assets} where ${assets.locationId} = ${locations.id} and ${assets.deletedAt} is null ${ids ? sql`and ${inArray(assets.id, ids)}` : sql``})`),
  },
  sorts: { name: locations.name, createdAt: locations.createdAt, updatedAt: locations.updatedAt },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: Row[]): Promise<Location[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const tree = await Tree.load(ctx, locations);
  const files = await filesOf(ctx, 'location', ids);
  const teamIds = await linkedIds(ctx, 'team', ids);
  const vendorIds = await linkedIds(ctx, 'vendor', ids);
  const teamsById = await teamRefs(ctx, [...teamIds.values()].flat());
  const vendorsById = await recordRefs(ctx, vendors, [...vendorIds.values()].flat());
  const owners = await recordRefs(ctx, customers, rows.map((r) => r.customerId));
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  return rows.map((r) => {
    const path = tree.path(r.id);
    return {
      id: r.id,
      name: r.name,
      address: r.address,
      description: r.description,
      code: r.code,
      parent: path.at(-1) ?? null,
      path,
      childCount: tree.children(r.id).length,
      teams: teamIds.get(r.id)!.flatMap((id) => teamsById.get(id) ?? []),
      vendors: vendorIds.get(r.id)!.flatMap((id) => vendorsById.get(id) ?? []),
      customer: owners.get(r.customerId ?? '') ?? null,
      ...files.get(r.id)!,
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

const one = async (ctx: Ctx, row: Row) => (await present(ctx, [row]))[0]!;

async function saveRelated(ctx: Ctx, id: string, before: Pick<Row, 'parentId' | 'customerId'>, input: Input): Promise<Changes> {
  const parent = await changeReference(ctx, locations, 'parentId', before.parentId, input.parentId);
  await assertNoCycle(ctx, locations, id, input.parentId);
  await setCode(ctx, 'location', id, input.code);
  return {
    ...parent,
    ...(await changeOwner(ctx, before.customerId, input.customerId)),
    ...(await setLinks(ctx, 'location', id, 'team', 'teamIds', input.teamIds)),
    ...(await setLinks(ctx, 'location', id, 'vendor', 'vendorIds', input.vendorIds)),
    ...(await linkFiles(ctx, 'location', id, input)),
  };
}

const columns = ({ teamIds, vendorIds, pictures, files, ...rest }: Input) => rest;

export async function listLocations(ctx: Ctx, params: ListParams): Promise<Page<Location>> {
  requirePermission(ctx, 'location.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getLocation(ctx: Ctx, id: string): Promise<Location> {
  requirePermission(ctx, 'location.view');
  return one(ctx, await findRecord(ctx, locations, id));
}

export async function addLocation(ctx: Ctx, input: z.output<typeof createLocation>): Promise<Location> {
  const row = await createRecord(
    ctx,
    'location',
    locations,
    columns(input),
    async (tx) => {
      await changeReference(tx, locations, 'parentId', null, input.parentId);
      await changeReference(tx, customers, 'customerId', null, input.customerId);
    },
    (tx, made) => saveRelated(tx, made.id, { parentId: null, customerId: null }, input),
  );
  return getFresh(ctx, row.id);
}

export async function changeLocation(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateLocation>): Promise<Location> {
  await updateRecord(ctx, 'location', locations, id, version, columns(input), (tx, before) => saveRelated(tx, id, before, input));
  return getFresh(ctx, id);
}

export const removeLocation = (ctx: Ctx, id: string, children?: 'reparent' | 'delete') =>
  deleteRecord(ctx, 'location', locations, id, async (tx, row) => {
    const alsoDeleted = await settleChildren(tx, 'location', locations, row, children);
    await leaveLocations(tx, [id, ...alsoDeleted]);
    await releaseCodes(tx, [id, ...alsoDeleted]);
  });

/** The person just saved it, so they see the result even without permission to browse. */
const getFresh = async (ctx: Ctx, id: string) => one(ctx, await findRecord(ctx, locations, id));
