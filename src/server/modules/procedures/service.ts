import { isDeepStrictEqual } from 'node:util';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createProcedure, Named, NamedMeter, Procedure, ProcedureVersion, updateProcedure } from '../../../shared/contracts/procedure';
import type { Page } from '../../../shared/filters';
import { checkItems, fieldsOf, isField, type Item, placeInside } from '../../../shared/procedure';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { createRecord, deleteRecord, findRecord, recordRefs, requireRecords, updateRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { linkedIds, linkedToFilter, setLinks } from '../../core/links';
import { listQuery, uuidFilter, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs, requireActivePeople } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { categories } from '../../db/schema/categories';
import { fileLinks } from '../../db/schema/files';
import { locations } from '../../db/schema/locations';
import { meters } from '../../db/schema/meters';
import { procedures, procedureVersions } from '../../db/schema/procedures';
import { teams } from '../../db/schema/teams';
import { filesOf, linkFiles, requireFiles } from '../files/service';

type Row = typeof procedures.$inferSelect;
type Input = Omit<z.output<typeof updateProcedure>, 'version' | 'publish'>;

const spec: ListSpec<typeof procedures> = {
  table: procedures,
  searchable: [procedures.name, procedures.description],
  filters: {
    category: linkedToFilter(procedures.id, 'category'),
    team: linkedToFilter(procedures.id, 'team'),
    location: linkedToFilter(procedures.id, 'location'),
    asset: linkedToFilter(procedures.id, 'asset'),
    creator: uuidFilter(procedures.createdBy),
  },
  sorts: { name: procedures.name, createdAt: procedures.createdAt, updatedAt: procedures.updatedAt },
  defaultSort: 'name:asc',
};

const filesIn = (items: Item[]) => [...new Set(fieldsOf(items).flatMap((f) => f.fileIds))];

/** The meters that fields ask to read. */
export async function metersIn(ctx: Ctx, items: Item[]): Promise<NamedMeter[]> {
  const ids = fieldsOf(items).flatMap((f) => f.meterId ?? []);
  if (!ids.length) return [];
  const rows = await ctx.db.select().from(meters).where(and(eq(meters.organizationId, ctx.orgId), inArray(meters.id, ids)));
  return rows.map(({ id, name, unit, deletedAt }) => ({ id, name, unit, deleted: deletedAt !== null }));
}

/** The people and teams that fields are assigned to, and their meters. */
export async function namesIn(ctx: Ctx, items: Item[]): Promise<Pick<Named, 'people' | 'teams' | 'meters'>> {
  const fields = fieldsOf(items);
  return {
    people: [...(await personRefs(ctx, fields.flatMap((f) => f.assignees.people))).values()],
    teams: [...(await recordRefs(ctx, teams, fields.flatMap((f) => f.assignees.teams))).values()],
    meters: await metersIn(ctx, items),
  };
}

async function present(ctx: Ctx, rows: Row[]): Promise<Procedure[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const files = await filesOf(ctx, 'procedure', ids);
  const people = await personRefs(ctx, rows.map((r) => r.createdBy));
  const of = async (type: 'category' | 'team' | 'location' | 'asset') => linkedIds(ctx, type, ids);
  const [categoryIds, teamIds, locationIds, assetIds] = [await of('category'), await of('team'), await of('location'), await of('asset')];
  const refs = {
    teams: await recordRefs(ctx, teams, [...teamIds.values()].flat()),
    locations: await recordRefs(ctx, locations, [...locationIds.values()].flat()),
    assets: await recordRefs(ctx, assets, [...assetIds.values()].flat()),
  };
  const chosen = [...categoryIds.values()].flat();
  const found = chosen.length ? await ctx.db.select().from(categories).where(and(eq(categories.organizationId, ctx.orgId), inArray(categories.id, chosen))) : [];
  const result: Procedure[] = [];
  for (const r of rows) {
    result.push({
      id: r.id,
      name: r.name,
      description: r.description,
      items: r.items,
      fieldCount: r.fieldCount,
      scoring: r.scoring,
      goal: r.goal,
      publishedVersion: r.publishedVersion,
      categories: categoryIds.get(r.id)!.flatMap((id) => found.filter((c) => c.id === id).map((c) => ({ id, name: c.name, deleted: c.deletedAt !== null, icon: c.icon, colour: c.colour }))),
      inCharge: teamIds.get(r.id)!.flatMap((id) => refs.teams.get(id) ?? []),
      locations: locationIds.get(r.id)!.flatMap((id) => refs.locations.get(id) ?? []),
      assets: assetIds.get(r.id)!.flatMap((id) => refs.assets.get(id) ?? []),
      files: files.get(r.id)!.files,
      ...(await namesIn(ctx, r.items)),
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    });
  }
  return result;
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, procedures, id)]))[0]!;

/** Everything the fields point to must exist here. What was already there may have been deleted since. */
async function checkInside(ctx: Ctx, items: Item[], before: Item[]): Promise<void> {
  const old = fieldsOf(before);
  const people = old.flatMap((f) => f.assignees.people);
  const groups = old.flatMap((f) => f.assignees.teams);
  const read = old.flatMap((f) => f.meterId ?? []);
  for (const [n, item] of items.entries()) {
    if (!isField(item)) continue;
    await requireFiles(ctx, `items.${n}.fileIds`, item.fileIds, false);
    await requireActivePeople(ctx, `items.${n}.assignees`, item.assignees.people, people);
    await requireRecords(ctx, teams, `items.${n}.assignees`, item.assignees.teams, groups);
    if (item.meterId) await requireRecords(ctx, meters, `items.${n}.meterId`, [item.meterId], read);
  }
}

const columns = ({ items, categoryIds, teamIds, locationIds, assetIds, ...rest }: Input) => rest;

async function saveRelated(ctx: Ctx, before: Pick<Row, 'id' | 'items'>, input: Input): Promise<Changes> {
  const { id } = before;
  const { items } = input;
  const changes: Changes = {
    ...(await setLinks(ctx, 'procedure', id, 'category', 'categoryIds', input.categoryIds)),
    ...(await setLinks(ctx, 'procedure', id, 'team', 'teamIds', input.teamIds)),
    ...(await setLinks(ctx, 'procedure', id, 'location', 'locationIds', input.locationIds)),
    ...(await setLinks(ctx, 'procedure', id, 'asset', 'assetIds', input.assetIds)),
  };
  if (!items || isDeepStrictEqual(items, before.items)) return changes;
  await checkInside(ctx, items, before.items);
  await linkFiles(ctx, 'procedure', id, { files: filesIn(items) });
  const count = fieldsOf(items).length;
  await ctx.db.update(procedures).set({ items, fieldCount: count }).where(eq(procedures.id, id));
  // The fields themselves are kept with each version; the history only needs to say that they changed.
  return { ...changes, items: { from: fieldsOf(before.items).length, to: count } };
}

/** Published procedures that have this one inside them. */
const around = (ctx: Ctx, id: string): Promise<Row[]> =>
  ctx.db
    .select()
    .from(procedures)
    .where(and(eq(procedures.organizationId, ctx.orgId), isNull(procedures.deletedAt), isNotNull(procedures.publishedVersion), sql`${procedures.items} @> ${JSON.stringify([{ type: 'procedure', procedureId: id }])}::jsonb`));

const latest = async (ctx: Ctx, row: Pick<Row, 'id'>) =>
  (await ctx.db.select().from(procedureVersions).where(eq(procedureVersions.procedureId, row.id)).orderBy(desc(procedureVersions.number)).limit(1))[0]!;

/** The newest version's id, or null for a draft. */
export const latestVersionId = async (ctx: Ctx, row: Row): Promise<string | null> => (row.publishedVersion ? (await latest(ctx, row)).id : null);

/** Whether the target is inside this one, however deep. */
async function contains(ctx: Ctx, items: Item[], target: string): Promise<boolean> {
  for (const item of items) {
    if (item.type !== 'procedure' || !item.procedureId) continue;
    if (item.procedureId === target) return true;
    const [row] = await ctx.db.select().from(procedures).where(and(eq(procedures.organizationId, ctx.orgId), eq(procedures.id, item.procedureId)));
    if (row && (await contains(ctx, row.items, target))) return true;
  }
  return false;
}

/** The items with those of nested procedures in their place. */
async function writeOut(ctx: Ctx, row: Row): Promise<Item[]> {
  const result: Item[] = [];
  for (const [n, item] of row.items.entries()) {
    if (item.type !== 'procedure') {
      result.push(item);
      continue;
    }
    const where = `items.${n}.procedureId`;
    const [inner] = await ctx.db.select().from(procedures).where(and(eq(procedures.organizationId, ctx.orgId), isNull(procedures.deletedAt), isNotNull(procedures.publishedVersion), eq(procedures.id, item.procedureId!)));
    if (!inner) throw invalid(where, 'This procedure is no longer available. Choose another.');
    if (inner.id === row.id || (await contains(ctx, inner.items, row.id))) throw invalid(where, 'A procedure cannot contain itself.');
    result.push({ ...item, label: inner.name }, ...placeInside(item.id, (await latest(ctx, inner)).items));
  }
  return result;
}

const MAX_FIELDS = 1000;

async function saveVersion(ctx: Ctx, { row, number, items }: { row: Row; number: number; items: Item[] }): Promise<string> {
  const [made] = await ctx.db
    .insert(procedureVersions)
    .values({ organizationId: ctx.orgId, procedureId: row.id, number, items, scoring: row.scoring, goal: row.goal, publishedBy: ctx.userId || null, publishedAt: ctx.now() })
    .returning();
  // The version keeps its files even when they are taken out of the procedure later.
  const kept = filesIn(items);
  if (kept.length) await ctx.db.insert(fileLinks).values(kept.map((fileId, position) => ({ organizationId: ctx.orgId, subjectType: 'procedure_version' as const, subjectId: made!.id, fileId, kind: 'file' as const, position })));
  return made!.id;
}

async function makeVersion(ctx: Ctx, row: Row): Promise<void> {
  const errors = checkItems(row.items);
  if (Object.keys(errors).length) throw new AppError('invalid', 'Some items need attention before this can be published.', errors);
  const items = await writeOut(ctx, row);
  if (items.length > MAX_FIELDS) throw invalid('items', 'This procedure has become too long. Split it into several.');
  const number = (row.publishedVersion ?? 0) + 1;
  await saveVersion(ctx, { row, number, items });
  await ctx.db.update(procedures).set({ publishedVersion: number, fieldCount: fieldsOf(items).length }).where(eq(procedures.id, row.id));
  await recordActivity(ctx, { subjectType: 'procedure', subjectId: row.id, verb: 'published', changes: { version: { from: row.publishedVersion, to: number } } });
  for (const outer of await around(ctx, row.id)) await makeVersion(ctx, outer);
}

/**
 * The version that asks what several procedures ask, each under its own title. Made again only when one of them changed.
 * `key` says for what.
 */
export async function combinedVersion(ctx: Ctx, key: string, name: string, parts: { id: string; title: string; versionId: string }[]): Promise<string> {
  const found = await ctx.db.select().from(procedureVersions).where(inArray(procedureVersions.id, parts.map((p) => p.versionId)));
  const versions = parts.map((p) => ({ ...p, version: found.find((v) => v.id === p.versionId)! }));
  const items = versions.flatMap(({ id, title, version }): Item[] => [{ id, type: 'procedure', label: title, showIf: null, procedureId: version.procedureId }, ...placeInside(id, version.items)]);
  const scoring = versions.some((v) => v.version.scoring);
  const now = ctx.now();
  const [before] = await ctx.db.select().from(procedures).where(and(eq(procedures.organizationId, ctx.orgId), eq(procedures.madeFor, key)));
  const last = before && (await latest(ctx, before));
  if (before?.name === name && last && isDeepStrictEqual([last.items, last.scoring], [items, scoring])) return last.id;
  const number = (last?.number ?? 0) + 1;
  const values = { name, items: [], fieldCount: fieldsOf(items).length, scoring, publishedVersion: number, updatedAt: now };
  const [row] = before
    ? await ctx.db.update(procedures).set(values).where(eq(procedures.id, before.id)).returning()
    : await ctx.db.insert(procedures).values({ ...values, organizationId: ctx.orgId, madeFor: key, createdAt: now }).returning();
  return saveVersion(ctx, { row: row!, number, items });
}

export async function listProcedures(ctx: Ctx, tab: 'templates' | 'drafts', params: ListParams): Promise<Page<Procedure>> {
  requirePermission(ctx, 'procedure.view');
  const where = tab === 'drafts' ? isNull(procedures.publishedVersion) : isNotNull(procedures.publishedVersion);
  const { items, total } = await listQuery(ctx, { ...spec, where }, params);
  return { items: await present(ctx, items), total };
}

export async function getProcedure(ctx: Ctx, id: string): Promise<Procedure> {
  requirePermission(ctx, 'procedure.view');
  return fresh(ctx, id);
}

export async function listVersions(ctx: Ctx, id: string): Promise<{ items: ProcedureVersion[] }> {
  requirePermission(ctx, 'procedure.view');
  await findRecord(ctx, procedures, id);
  const rows = await ctx.db.select().from(procedureVersions).where(eq(procedureVersions.procedureId, id)).orderBy(desc(procedureVersions.number)).limit(100);
  const people = await personRefs(ctx, rows.map((r) => r.publishedBy));
  const files = await filesOf(ctx, 'procedure_version', rows.map((r) => r.id));
  const items: ProcedureVersion[] = [];
  for (const r of rows) {
    items.push({ number: r.number, items: r.items, ...(await namesIn(ctx, r.items)), files: files.get(r.id)!.files, publishedBy: people.get(r.publishedBy ?? '') ?? null, publishedAt: r.publishedAt });
  }
  return { items };
}

export async function addProcedure(ctx: Ctx, { publish, ...input }: z.output<typeof createProcedure>): Promise<Procedure> {
  const id = await inTx(ctx, async (tx) => {
    const row = await createRecord(tx, 'procedure', procedures, columns(input), async () => {}, (inner, made) => saveRelated(inner, made, input));
    if (publish) await makeVersion(tx, await findRecord(tx, procedures, row.id));
    return row.id;
  });
  return fresh(ctx, id);
}

export async function changeProcedure(ctx: Ctx, id: string, { version, publish, ...input }: z.output<typeof updateProcedure>): Promise<Procedure> {
  await inTx(ctx, async (tx) => {
    const before = await findRecord(tx, procedures, id, true);
    await updateRecord(tx, 'procedure', procedures, id, version, columns(input), (inner, row) => saveRelated(inner, row, input));
    const after = await findRecord(tx, procedures, id);
    const changed = !isDeepStrictEqual([before.items, before.scoring, before.goal], [after.items, after.scoring, after.goal]);
    if (before.publishedVersion ? changed : publish) await makeVersion(tx, after);
  });
  return fresh(ctx, id);
}

export const removeProcedure = (ctx: Ctx, id: string): Promise<void> =>
  deleteRecord(ctx, 'procedure', procedures, id, async (tx) => {
    const [outer] = await around(tx, id);
    if (outer) throw new AppError('invalid', `This is used in “${outer.name}”. Take it out there first.`);
  });
