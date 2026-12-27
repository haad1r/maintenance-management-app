import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createVendor, updateVendor, Vendor } from '../../../shared/contracts/vendor';
import type { Page } from '../../../shared/filters';
import type { Ctx } from '../../core/context';
import { createRecord, deleteRecord, findRecord, updateRecord } from '../../core/crud';
import { linkedFrom, linkedFromFilter, setLinkedFrom } from '../../core/links';
import { arrayFilter, listQuery, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';
import { parts } from '../../db/schema/parts';
import { vendors } from '../../db/schema/vendors';
import { filesOf, linkFiles } from '../files/service';

type Row = typeof vendors.$inferSelect;
type Input = Omit<z.output<typeof updateVendor>, 'version'>;

const contactText = sql`(select string_agg(concat_ws(' ', c->>'name', c->>'email', c->>'phone'), ' ') from jsonb_array_elements(${vendors.contacts}) c)`;

export const spec: ListSpec<typeof vendors> = {
  table: vendors,
  searchable: [vendors.name, vendors.description, contactText],
  filters: { types: arrayFilter(vendors.types), location: linkedFromFilter(vendors.id, 'location'), asset: linkedFromFilter(vendors.id, 'asset'), part: linkedFromFilter(vendors.id, 'part') },
  sorts: { name: vendors.name, createdAt: vendors.createdAt, updatedAt: vendors.updatedAt },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: Row[]): Promise<Vendor[]> {
  const ids = rows.map((r) => r.id);
  const files = await filesOf(ctx, 'vendor', ids);
  const locationsOf = await linkedFrom(ctx, 'location', locations, ids);
  const assetsOf = await linkedFrom(ctx, 'asset', assets, ids);
  const partsOf = await linkedFrom(ctx, 'part', parts, ids);
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    colour: r.colour,
    description: r.description,
    types: r.types,
    contacts: r.contacts,
    locations: locationsOf.get(r.id)!,
    assets: assetsOf.get(r.id)!,
    parts: partsOf.get(r.id)!,
    ...files.get(r.id)!,
    createdBy: people.get(r.createdBy ?? '') ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    version: r.version,
  }));
}

const saveRelated = async (ctx: Ctx, id: string, input: Input): Promise<Changes> => ({
  ...(await setLinkedFrom(ctx, 'location', locations, 'vendor', id, 'locationIds', input.locationIds)),
  ...(await setLinkedFrom(ctx, 'asset', assets, 'vendor', id, 'assetIds', input.assetIds)),
  ...(await setLinkedFrom(ctx, 'part', parts, 'vendor', id, 'partIds', input.partIds)),
  ...(await linkFiles(ctx, 'vendor', id, input)),
});

const columns = ({ locationIds, assetIds, partIds, pictures, files, ...rest }: Input) => rest;

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, vendors, id)]))[0]!;

export async function listVendors(ctx: Ctx, params: ListParams): Promise<Page<Vendor>> {
  requirePermission(ctx, 'vendor.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getVendor(ctx: Ctx, id: string): Promise<Vendor> {
  requirePermission(ctx, 'vendor.view');
  return fresh(ctx, id);
}

export async function addVendor(ctx: Ctx, input: z.output<typeof createVendor>): Promise<Vendor> {
  const values = { types: [], contacts: [], ...columns(input) };
  const row = await createRecord(ctx, 'vendor', vendors, values, async () => {}, (tx, made) => saveRelated(tx, made.id, input));
  return fresh(ctx, row.id);
}

export async function changeVendor(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateVendor>): Promise<Vendor> {
  await updateRecord(ctx, 'vendor', vendors, id, version, columns(input), (tx) => saveRelated(tx, id, input));
  return fresh(ctx, id);
}

export const removeVendor = (ctx: Ctx, id: string) => deleteRecord(ctx, 'vendor', vendors, id);
