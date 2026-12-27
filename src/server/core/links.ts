import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { RecordRef } from '../../shared/contracts/common';
import type { Changes } from '../db/schema/activity';
import { assets } from '../db/schema/assets';
import { categories } from '../db/schema/categories';
import { recordLinks, type LinkSource, type LinkTarget } from '../db/schema/links';
import { locations } from '../db/schema/locations';
import { teams } from '../db/schema/teams';
import { vendors } from '../db/schema/vendors';
import type { Ctx } from './context';
import { recordRefs, requireRecords, touchRecords, type RecordTable } from './crud';
import { linkFilter } from './listing';
import { personRefs, requireActivePeople } from './people';

const TARGETS: Record<Exclude<LinkTarget, 'person'>, RecordTable> = { team: teams, vendor: vendors, category: categories, location: locations, asset: assets, relevant_team: teams };

/** The linked ids of each record, in order. */
export async function linkedIds(ctx: Ctx, toType: LinkTarget, fromIds: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>(fromIds.map((id) => [id, []]));
  if (!fromIds.length) return result;
  const rows = await ctx.db
    .select()
    .from(recordLinks)
    .where(and(eq(recordLinks.organizationId, ctx.orgId), eq(recordLinks.toType, toType), inArray(recordLinks.fromId, fromIds)))
    .orderBy(asc(recordLinks.position));
  for (const r of rows) result.get(r.fromId)!.push(r.toId);
  return result;
}

const namesOf = async (ctx: Ctx, toType: LinkTarget, ids: string[]): Promise<string[]> => {
  const refs = toType === 'person' ? await personRefs(ctx, ids) : await recordRefs(ctx, TARGETS[toType], ids);
  return ids.map((id) => refs.get(id)?.name ?? '');
};

const changedIds = (a: string[], b: string[]) => [...a.filter((id) => !b.includes(id)), ...b.filter((id) => !a.includes(id))];

/** Replaces one kind of link. `ids` undefined means it is not being changed. */
export async function setLinks(
  ctx: Ctx,
  fromType: LinkSource,
  fromId: string,
  toType: LinkTarget,
  field: string,
  ids: string[] | undefined,
): Promise<Changes> {
  if (!ids) return {};
  const current = (await linkedIds(ctx, toType, [fromId])).get(fromId)!;
  if (JSON.stringify(current) === JSON.stringify(ids)) return {};
  if (toType === 'person') await requireActivePeople(ctx, field, ids, current);
  else await requireRecords(ctx, TARGETS[toType], field, ids, current);
  await ctx.db.delete(recordLinks).where(and(eq(recordLinks.fromId, fromId), eq(recordLinks.toType, toType)));
  if (ids.length) {
    await ctx.db.insert(recordLinks).values(ids.map((toId, position) => ({ organizationId: ctx.orgId, fromType, fromId, toType, toId, position })));
  }
  // Vendors list their locations, assets and parts too, and assets their parts, so both sides of those links can be edited.
  if (toType === 'vendor' && (fromType === 'location' || fromType === 'asset' || fromType === 'part')) await touchRecords(ctx, 'vendor', vendors, changedIds(current, ids));
  if (toType === 'asset' && fromType === 'part') await touchRecords(ctx, 'asset', assets, changedIds(current, ids));
  return { [field]: { from: await namesOf(ctx, toType, current), to: await namesOf(ctx, toType, ids) } };
}

/** Live records that link to each of `toIds`, for showing from the other side. */
export async function linkedFrom(ctx: Ctx, fromType: LinkSource, table: RecordTable, toIds: string[]): Promise<Map<string, RecordRef[]>> {
  const result = new Map<string, RecordRef[]>(toIds.map((id) => [id, []]));
  if (!toIds.length) return result;
  const rows = await ctx.db
    .select()
    .from(recordLinks)
    .where(and(eq(recordLinks.organizationId, ctx.orgId), eq(recordLinks.fromType, fromType), inArray(recordLinks.toId, toIds)));
  const refs = await recordRefs(ctx, table, rows.map((r) => r.fromId));
  for (const r of rows) {
    const ref = refs.get(r.fromId);
    if (ref && !ref.deleted) result.get(r.toId)!.push(ref);
  }
  for (const list of result.values()) list.sort((x, y) => x.name.localeCompare(y.name));
  return result;
}

/** Sets links from the other side, such as a vendor's locations. */
export async function setLinkedFrom(
  ctx: Ctx,
  fromType: LinkSource,
  table: RecordTable,
  toType: LinkTarget,
  toId: string,
  field: string,
  ids: string[] | undefined,
): Promise<Changes> {
  if (!ids) return {};
  const current = (await linkedFrom(ctx, fromType, table, [toId])).get(toId)!;
  const had = current.map((r) => r.id);
  const added = ids.filter((id) => !had.includes(id));
  const removed = had.filter((id) => !ids.includes(id));
  if (!added.length && !removed.length) return {};
  await requireRecords(ctx, table, field, added);
  if (removed.length) await ctx.db.delete(recordLinks).where(and(eq(recordLinks.toId, toId), inArray(recordLinks.fromId, removed)));
  if (added.length) {
    await ctx.db.insert(recordLinks).values(added.map((fromId) => ({ organizationId: ctx.orgId, fromType, fromId, toType, toId, position: 1000 })));
  }
  await touchRecords(ctx, fromType, table, [...added, ...removed]);
  const names = (await linkedFrom(ctx, fromType, table, [toId])).get(toId)!.map((r) => r.name);
  return { [field]: { from: current.map((r) => r.name), to: names } };
}

const matches = (column: PgColumn, ids?: string[]): SQL => (ids ? sql`and ${inArray(column, ids)}` : sql``);

/** Filters records by what they link to. */
export const linkedToFilter = (id: PgColumn, toType: LinkTarget) =>
  linkFilter((ids) => sql`exists (select 1 from ${recordLinks} where ${recordLinks.fromId} = ${id} and ${recordLinks.toType} = ${toType} ${matches(recordLinks.toId, ids)})`);

/** Filters records by what links to them. */
export const linkedFromFilter = (id: PgColumn, fromType: LinkSource) =>
  linkFilter((ids) => sql`exists (select 1 from ${recordLinks} where ${recordLinks.toId} = ${id} and ${recordLinks.fromType} = ${fromType} ${matches(recordLinks.fromId, ids)})`);
