import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createTemplate, Template, updateTemplate } from '../../../shared/contracts/template';
import type { Page } from '../../../shared/filters';
import { emptyFields, type TemplateInput } from '../../../shared/template';
import { inTx, scoped, type Ctx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, updateRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { linkedIds, linkedToFilter, setLinks } from '../../core/links';
import { arrayFilter, listQuery, uuidFilter, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs, teamRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { withinFilter } from '../../core/tree';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { categories } from '../../db/schema/categories';
import { locations } from '../../db/schema/locations';
import { procedures } from '../../db/schema/procedures';
import { templates } from '../../db/schema/templates';
import { teams } from '../../db/schema/teams';
import { vendors } from '../../db/schema/vendors';
import { filesOf, linkFiles } from '../files/service';
import { plannedOf, setPlanned } from '../parts/planned';
import { living } from '../workorders/repeat';

type Row = typeof templates.$inferSelect;
type Input = Omit<z.output<typeof updateTemplate>, 'version'>;

const spec: ListSpec<typeof templates> = {
  table: templates,
  searchable: [templates.name, templates.description],
  filters: {
    relevantTeam: linkedToFilter(templates.id, 'relevant_team'),
    location: withinFilter(templates.locationId, locations),
    asset: uuidFilter(templates.assetId),
    assetTypes: (f, ctx) => sql`exists (select 1 from ${assets} where ${assets.id} = ${templates.assetId} and ${arrayFilter(assets.types)(f, ctx)})`,
    category: linkedToFilter(templates.id, 'category'),
    procedure: uuidFilter(templates.procedureId),
    creator: uuidFilter(templates.createdBy),
  },
  sorts: { name: templates.name, createdAt: templates.createdAt, updatedAt: templates.updatedAt },
  defaultSort: 'name:asc',
};

async function present(ctx: Ctx, rows: Row[]): Promise<Template[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const links = {
    person: await linkedIds(ctx, 'person', ids),
    team: await linkedIds(ctx, 'team', ids),
    relevant: await linkedIds(ctx, 'relevant_team', ids),
    category: await linkedIds(ctx, 'category', ids),
    vendor: await linkedIds(ctx, 'vendor', ids),
  };
  const all = (m: Map<string, string[]>) => [...m.values()].flat();
  const people = await personRefs(ctx, [...all(links.person), ...rows.map((r) => r.createdBy)]);
  // Unlike other records, a team does not show that it was deleted, so it is left out.
  const teamsById = await teamRefs(ctx, [...(await living(ctx, teams, [...all(links.team), ...all(links.relevant)]))]);
  const refs = {
    vendor: await recordRefs(ctx, vendors, all(links.vendor)),
    procedure: await recordRefs(ctx, procedures, rows.map((r) => r.procedureId)),
    location: await recordRefs(ctx, locations, rows.map((r) => r.locationId)),
    asset: await recordRefs(ctx, assets, rows.map((r) => r.assetId)),
  };
  const chosen = all(links.category);
  const found = chosen.length ? await ctx.db.select().from(categories).where(and(eq(categories.organizationId, ctx.orgId), inArray(categories.id, chosen))) : [];
  const files = await filesOf(ctx, 'template', ids);
  const planned = await plannedOf(ctx, ids);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    estimatedMinutes: r.estimatedMinutes,
    workType: r.workType,
    priority: r.priority,
    procedure: refs.procedure.get(r.procedureId ?? '') ?? null,
    location: refs.location.get(r.locationId ?? '') ?? null,
    asset: refs.asset.get(r.assetId ?? '') ?? null,
    assignees: links.person.get(r.id)!.flatMap((id) => people.get(id) ?? []),
    teams: links.team.get(r.id)!.flatMap((id) => teamsById.get(id) ?? []),
    relevantTeams: links.relevant.get(r.id)!.flatMap((id) => teamsById.get(id) ?? []),
    categories: links.category.get(r.id)!.flatMap((id) => found.filter((c) => c.id === id).map((c) => ({ id, name: c.name, deleted: c.deletedAt !== null, icon: c.icon, colour: c.colour }))),
    vendors: links.vendor.get(r.id)!.flatMap((id) => refs.vendor.get(id) ?? []),
    parts: planned.get(r.id)!,
    ...files.get(r.id)!,
    hidden: r.hidden,
    required: r.required,
    createdBy: people.get(r.createdBy ?? '') ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    version: r.version,
  }));
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, templates, id)]))[0]!;
const ids = (list: { id: string }[]) => list.map((i) => i.id);

/** What a work order would hold if made from this template now: nothing deleted, and nobody who has left. */
function usable(t: Template) {
  const kept = <T extends { deleted: boolean }>(list: T[]) => list.filter((r) => !r.deleted);
  const one = (r: Template['location']) => (r && !r.deleted ? r.id : null);
  const values = {
    description: t.description,
    estimatedMinutes: t.estimatedMinutes,
    workType: t.workType,
    priority: t.priority,
    procedureId: one(t.procedure),
    locationId: one(t.location),
    assetId: one(t.asset),
    assigneeIds: ids(t.assignees.filter((p) => p.active)),
    teamIds: ids(t.teams),
    categoryIds: ids(kept(t.categories)),
    vendorIds: ids(kept(t.vendors)),
    parts: t.parts.filter((p) => !p.part.deleted).map((p) => ({ partId: p.part.id, locationId: one(p.location), quantity: p.quantity })),
    pictures: ids(t.pictures),
    files: ids(t.files),
  };
  return values satisfies TemplateInput;
}

/** For making a work order. Says so plainly when the template is gone. */
export async function templateFor(ctx: Ctx, id: string) {
  requirePermission(ctx, 'template.view');
  const [row] = await ctx.db.select().from(templates).where(and(scoped(ctx, templates), eq(templates.id, id)));
  if (!row) throw invalid('templateId', 'This template is no longer available.');
  const template = (await present(ctx, [row]))[0]!;
  return { values: usable(template), required: template.required };
}

async function checkProcedure(ctx: Ctx, before: string | null, id: string | null | undefined): Promise<Changes> {
  if (id && id !== before) {
    const found = await ctx.db.$count(procedures, and(scoped(ctx, procedures), isNotNull(procedures.publishedVersion), eq(procedures.id, id)));
    if (!found) throw invalid('procedureId', 'This is no longer available. Choose another from the list.');
  }
  return changeReference(ctx, procedures, 'procedureId', before, id);
}

const references = async (ctx: Ctx, before: Pick<Row, 'procedureId' | 'locationId' | 'assetId'>, input: Input): Promise<Changes> => ({
  ...(await checkProcedure(ctx, before.procedureId, input.procedureId)),
  ...(await changeReference(ctx, locations, 'locationId', before.locationId, input.locationId)),
  ...(await changeReference(ctx, assets, 'assetId', before.assetId, input.assetId)),
});

const saveRelated = async (ctx: Ctx, id: string, input: Input): Promise<Changes> => ({
  ...(await setLinks(ctx, 'template', id, 'person', 'assigneeIds', input.assigneeIds)),
  ...(await setLinks(ctx, 'template', id, 'team', 'teamIds', input.teamIds)),
  ...(await setLinks(ctx, 'template', id, 'relevant_team', 'relevantTeamIds', input.relevantTeamIds)),
  ...(await setLinks(ctx, 'template', id, 'category', 'categoryIds', input.categoryIds)),
  ...(await setLinks(ctx, 'template', id, 'vendor', 'vendorIds', input.vendorIds)),
  ...(await setPlanned(ctx, id, input.parts)),
  ...(await linkFiles(ctx, 'template', id, input)),
});

const columns = ({ assigneeIds, teamIds, relevantTeamIds, categoryIds, vendorIds, parts, pictures, files, ...rest }: Input) => rest;

/** Nobody could fill in what they cannot see. */
async function checked(ctx: Ctx, id: string): Promise<Template> {
  const template = await fresh(ctx, id);
  const unseen = template.required.filter((f) => template.hidden.includes(f));
  const errors = emptyFields(unseen, usable(template), 'This is required, so fill it in here or show it.');
  if (Object.keys(errors).length) throw new AppError('invalid', 'A required field is hidden but empty.', errors);
  return template;
}

export async function listTemplates(ctx: Ctx, params: ListParams): Promise<Page<Template>> {
  requirePermission(ctx, 'template.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getTemplate(ctx: Ctx, id: string): Promise<Template> {
  requirePermission(ctx, 'template.view');
  return fresh(ctx, id);
}

export const addTemplate = (ctx: Ctx, input: z.output<typeof createTemplate>): Promise<Template> =>
  inTx(ctx, async (tx) => {
    const none = { procedureId: null, locationId: null, assetId: null };
    const row = await createRecord(tx, 'template', templates, columns(input), (inner) => references(inner, none, input), (inner, made) => saveRelated(inner, made.id, input));
    return checked(tx, row.id);
  });

export const changeTemplate = (ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateTemplate>): Promise<Template> =>
  inTx(ctx, async (tx) => {
    await updateRecord(tx, 'template', templates, id, version, columns(input), async (inner, before) => ({ ...(await references(inner, before, input)), ...(await saveRelated(inner, id, input)) }));
    return checked(tx, id);
  });

export const removeTemplate = (ctx: Ctx, id: string): Promise<void> => deleteRecord(ctx, 'template', templates, id);
