import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { RecordRef } from '../../../shared/contracts/common';
import type { createCustomer, Customer, updateCustomer } from '../../../shared/contracts/customer';
import { USUAL_FIELDS } from '../../../shared/contracts/portal';
import type { Page } from '../../../shared/filters';
import { inTx, scoped, type Ctx } from '../../core/context';
import { createRecord, deleteRecord, findRecord, requireRecords, touchRecords, updateRecord } from '../../core/crud';
import { linkFilter, listQuery, type ListParams, type ListSpec } from '../../core/listing';
import { AppError } from '../../core/errors';
import { personRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { customers } from '../../db/schema/customers';
import { locations } from '../../db/schema/locations';
import { portals } from '../../db/schema/portals';
import { quotes } from '../../db/schema/quotes';
import { workorders } from '../../db/schema/workorders';
import { filesOf, linkFiles } from '../files/service';
import { addLocation } from '../locations/service';
import { addPortal } from '../portals/service';

type Row = typeof customers.$inferSelect;
type Input = Omit<z.output<typeof updateCustomer>, 'version'>;

const contactText = sql`(select string_agg(concat_ws(' ', c->>'name', c->>'email', c->>'phone'), ' ') from jsonb_array_elements(${customers.contacts}) c)`;
const owning = (table: typeof locations | typeof assets) =>
  linkFilter((ids) => sql`exists (select 1 from ${table} where ${table.customerId} = ${customers.id} and ${table.deletedAt} is null ${ids ? sql`and ${inArray(table.id, ids)}` : sql``})`);

export const spec: ListSpec<typeof customers> = {
  table: customers,
  searchable: [customers.name, customers.notes, contactText],
  filters: { location: owning(locations), asset: owning(assets) },
  sorts: { name: customers.name, createdAt: customers.createdAt, updatedAt: customers.updatedAt },
  defaultSort: 'name:asc',
};

/** What belongs to each customer, by name. */
async function owned(ctx: Ctx, table: typeof locations | typeof assets, ids: string[]): Promise<Map<string, RecordRef[]>> {
  const t = table as typeof locations;
  const rows = ids.length ? await ctx.db.select({ id: t.id, name: t.name, customerId: t.customerId }).from(t).where(and(scoped(ctx, t), inArray(t.customerId, ids))).orderBy(asc(t.name), asc(t.id)) : [];
  return new Map(ids.map((id) => [id, rows.filter((r) => r.customerId === id).map((r) => ({ id: r.id, name: r.name, deleted: false }))]));
}

async function present(ctx: Ctx, rows: Row[]): Promise<Customer[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const files = await filesOf(ctx, 'customer', ids);
  const locationsOf = await owned(ctx, locations, ids);
  const assetsOf = await owned(ctx, assets, ids);
  const doors = can(ctx, 'portal.manage') ? await ctx.db.select().from(portals).where(and(scoped(ctx, portals), inArray(portals.customerId, ids))).orderBy(asc(portals.name)) : [];
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    notes: r.notes,
    contacts: r.contacts,
    locations: locationsOf.get(r.id)!,
    assets: assetsOf.get(r.id)!,
    portals: doors.filter((p) => p.customerId === r.id).map(({ id, name, token, enabled }) => ({ id, name, token, enabled })),
    ...files.get(r.id)!,
    createdBy: people.get(r.createdBy ?? '') ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    version: r.version,
  }));
}

/** A location has one customer, so taking it from another is a change for that one as well. */
async function setLocations(ctx: Ctx, id: string, ids: string[] | undefined): Promise<Changes> {
  if (!ids) return {};
  const current = (await owned(ctx, locations, [id])).get(id)!;
  const had = current.map((l) => l.id);
  const added = ids.filter((l) => !had.includes(l));
  const removed = had.filter((l) => !ids.includes(l));
  if (!added.length && !removed.length) return {};
  await requireRecords(ctx, locations, 'locationIds', added);
  const losing = added.length ? await ctx.db.selectDistinct({ id: locations.customerId }).from(locations).where(and(inArray(locations.id, added), isNotNull(locations.customerId))) : [];
  if (removed.length) await ctx.db.update(locations).set({ customerId: null }).where(inArray(locations.id, removed));
  if (added.length) await ctx.db.update(locations).set({ customerId: id }).where(inArray(locations.id, added));
  await touchRecords(ctx, 'location', locations, [...added, ...removed]);
  await touchRecords(ctx, 'customer', customers, losing.map((l) => l.id!));
  const now = (await owned(ctx, locations, [id])).get(id)!;
  return { locationIds: { from: current.map((l) => l.name), to: now.map((l) => l.name) } };
}

const saveRelated = async (ctx: Ctx, id: string, input: Input): Promise<Changes> => ({
  ...(await setLocations(ctx, id, input.locationIds)),
  ...(await linkFiles(ctx, 'customer', id, input)),
});

const columns = ({ locationIds, pictures, files, ...rest }: Input) => rest;

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, customers, id)]))[0]!;

export async function listCustomers(ctx: Ctx, params: ListParams): Promise<Page<Customer>> {
  requirePermission(ctx, 'customer.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getCustomer(ctx: Ctx, id: string): Promise<Customer> {
  requirePermission(ctx, 'customer.view');
  return fresh(ctx, id);
}

export async function addCustomer(ctx: Ctx, { newLocation, portal, ...input }: z.output<typeof createCustomer>): Promise<Customer> {
  requirePermission(ctx, 'customer.create');
  const id = await inTx(ctx, async (tx) => {
    const row = await createRecord(tx, 'customer', customers, { contacts: [], ...columns(input) }, async () => {}, (inner, made) => saveRelated(inner, made.id, input));
    if (newLocation) {
      const { id: locationId } = await addLocation(tx, { name: input.name });
      await tx.db.update(locations).set({ customerId: row.id }).where(eq(locations.id, locationId));
    }
    if (portal) await addPortal(tx, { name: input.name, fields: USUAL_FIELDS, customerId: row.id });
    return row.id;
  });
  return fresh(ctx, id);
}

export async function changeCustomer(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateCustomer>): Promise<Customer> {
  await updateRecord(ctx, 'customer', customers, id, version, columns(input), (tx) => saveRelated(tx, id, input));
  return fresh(ctx, id);
}

/** Their places and assets stay, as nobody's. Their portals close, because those showed only their places. */
export const removeCustomer = (ctx: Ctx, id: string) =>
  deleteRecord(ctx, 'customer', customers, id, async (tx) => {
    const [open] = await tx.db
      .select({ number: quotes.number })
      .from(quotes)
      .leftJoin(workorders, and(eq(workorders.id, quotes.workorderId), isNull(workorders.deletedAt)))
      .where(and(scoped(tx, quotes), eq(quotes.customerId, id), or(eq(quotes.status, 'sent'), and(eq(quotes.status, 'approved'), isNull(workorders.id)))))
      .limit(1);
    if (open) throw new AppError('invalid', `Quote #${open.number} still needs this customer. Finish it, take it back or delete it first.`);
    for (const [entity, table] of [['location', locations], ['asset', assets]] as const) {
      const t = table as typeof locations;
      const freed = await tx.db.update(t).set({ customerId: null }).where(and(scoped(tx, t), eq(t.customerId, id))).returning({ id: t.id });
      await touchRecords(tx, entity, t, freed.map((r) => r.id));
    }
    await tx.db.update(portals).set({ enabled: false, version: sql`${portals.version} + 1` }).where(and(scoped(tx, portals), eq(portals.customerId, id)));
  });
