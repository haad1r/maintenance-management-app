import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { type Action, ACTION_NEEDS, type ActionResult, type Automation, type AutomationRun, type createAutomation, type updateAutomation } from '../../../shared/contracts/automation';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { type Ctx, inTx, scoped } from '../../core/context';
import { createRecord, deleteRecord, findRecord, recordRefs, requireRecords, updateRecord } from '../../core/crud';
import { linkFilter, listQuery, yesOrNo, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs, requireActivePeople, teamRefs } from '../../core/people';
import { can, requireOwnOrAny, requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { assets } from '../../db/schema/assets';
import { automationRuns, automations } from '../../db/schema/automations';
import { meterReadings, meters } from '../../db/schema/meters';
import { requests } from '../../db/schema/requests';
import { teams } from '../../db/schema/teams';
import { templates } from '../../db/schema/templates';
import { workorders } from '../../db/schema/workorders';

type Row = typeof automations.$inferSelect;
type Plan = Pick<Row, 'triggers' | 'actions'>;

const triggered = (condition?: SQL) => sql`exists (select 1 from jsonb_array_elements(${automations.triggers}) as t join ${meters} on ${meters.id} = (t->>'meterId')::uuid ${condition ? sql`where ${condition}` : sql``})`;

const spec: ListSpec<typeof automations> = {
  table: automations,
  searchable: [automations.name, automations.description],
  filters: {
    enabled: yesOrNo(() => eq(automations.enabled, true)),
    meter: linkFilter((ids) => triggered(ids && inArray(meters.id, ids))),
    asset: linkFilter((ids) => triggered(ids ? inArray(meters.assetId, ids) : sql`${meters.assetId} is not null`)),
  },
  sorts: { name: automations.name, createdAt: automations.createdAt, updatedAt: automations.updatedAt },
  defaultSort: 'name:asc',
};

const peopleIn = (actions: Action[]) => actions.flatMap((a) => (a.kind === 'create_workorder' ? a.assigneeIds : a.kind === 'notify' ? a.userIds : []));
const teamsIn = (actions: Action[]) => actions.flatMap((a) => ('teamIds' in a ? a.teamIds : []));
const templatesIn = (actions: Action[]) => actions.flatMap((a) => (a.kind === 'create_workorder' && a.templateId ? [a.templateId] : []));

async function metersById(ctx: Ctx, ids: string[]): Promise<Map<string, Automation['meters'][number]>> {
  if (!ids.length) return new Map();
  const rows = await ctx.db.select().from(meters).where(and(eq(meters.organizationId, ctx.orgId), inArray(meters.id, ids)));
  const assetsById = await recordRefs(ctx, assets, rows.map((m) => m.assetId));
  return new Map(rows.map((m) => [m.id, { id: m.id, name: m.name, unit: m.unit, deleted: m.deletedAt !== null, asset: assetsById.get(m.assetId ?? '') ?? null }]));
}

async function present(ctx: Ctx, rows: Row[]): Promise<Automation[]> {
  if (!rows.length) return [];
  const actions = rows.flatMap((r) => r.actions);
  const meterOf = await metersById(ctx, rows.flatMap((r) => r.triggers.map((t) => t.meterId)));
  const people = await personRefs(ctx, [...peopleIn(actions), ...rows.map((r) => r.createdBy)]);
  const teamsById = await teamRefs(ctx, teamsIn(actions));
  const templatesById = await recordRefs(ctx, templates, templatesIn(actions));
  const last = await ctx.db.selectDistinctOn([automationRuns.automationId], { id: automationRuns.automationId, at: automationRuns.at, outcome: automationRuns.outcome })
    .from(automationRuns).where(inArray(automationRuns.automationId, rows.map((r) => r.id))).orderBy(automationRuns.automationId, desc(automationRuns.at));
  const each = <T>(all: Map<string, T>, ids: string[]) => [...new Set(ids)].flatMap((id) => all.get(id) ?? []);
  return rows.map((r) => {
    const run = last.find((x) => x.id === r.id);
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      enabled: r.enabled,
      triggers: r.triggers,
      conditions: r.conditions,
      actions: r.actions,
      throttleHours: r.throttleHours,
      meters: each(meterOf, r.triggers.map((t) => t.meterId)),
      templates: each(templatesById, templatesIn(r.actions)),
      people: each(people, peopleIn(r.actions)),
      teams: each(teamsById, teamsIn(r.actions)),
      lastRun: run ? { at: run.at, outcome: run.outcome } : null,
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, automations, id)]))[0]!;

/** An automation may do no more than whoever saves it. */
function requireAllowed(ctx: Ctx, actions: Action[]): void {
  actions.forEach((a, n) => {
    if (!can(ctx, ACTION_NEEDS[a.kind])) throw invalid(`actions.${n}`, 'You may not do this yourself, so an automation cannot do it for you.');
  });
}

async function check(ctx: Ctx, { triggers, actions }: Plan, before: Plan = { triggers: [], actions: [] }): Promise<void> {
  requireAllowed(ctx, actions);
  const had = before.triggers.map((t) => t.meterId);
  for (const [n, t] of triggers.entries()) await requireRecords(ctx, meters, `triggers.${n}.meterId`, [t.meterId], had);
  const used = [...(await metersById(ctx, triggers.map((t) => t.meterId))).values()].filter((m) => !m.deleted);
  for (const [n, a] of actions.entries()) {
    const at = `actions.${n}`;
    if (a.kind === 'change_asset_status' && used.some((m) => !m.asset)) throw invalid(at, 'Every meter above must belong to an asset for this.');
    if (a.kind === 'create_workorder') {
      await requireActivePeople(ctx, `${at}.assigneeIds`, a.assigneeIds, peopleIn(before.actions));
      if (a.templateId && !can(ctx, 'template.view') && !templatesIn(before.actions).includes(a.templateId)) throw invalid(`${at}.templateId`, 'You may not see templates, so you cannot use one here.');
      if (a.templateId) await requireRecords(ctx, templates, `${at}.templateId`, [a.templateId], templatesIn(before.actions));
    }
    if (a.kind === 'notify') await requireActivePeople(ctx, `${at}.userIds`, a.userIds, peopleIn(before.actions));
    if ('teamIds' in a) await requireRecords(ctx, teams, `${at}.teamIds`, a.teamIds, teamsIn(before.actions));
  }
}

export async function listAutomations(ctx: Ctx, params: ListParams): Promise<Page<Automation>> {
  requirePermission(ctx, 'automation.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getAutomation(ctx: Ctx, id: string): Promise<Automation> {
  requirePermission(ctx, 'automation.view');
  return fresh(ctx, id);
}

export async function addAutomation(ctx: Ctx, input: z.output<typeof createAutomation>): Promise<Automation> {
  const row = await createRecord(ctx, 'automation', automations, input, (tx) => check(tx, input), async () => {});
  return fresh(ctx, row.id);
}

export async function changeAutomation(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateAutomation>): Promise<Automation> {
  await updateRecord(ctx, 'automation', automations, id, version, input, async (tx, before) => {
    await check(tx, { triggers: input.triggers ?? before.triggers, actions: input.actions ?? before.actions }, before);
    return {};
  });
  return fresh(ctx, id);
}

export const removeAutomation = (ctx: Ctx, id: string): Promise<void> => deleteRecord(ctx, 'automation', automations, id);

/** Does not touch the version: someone editing it should not be interrupted by this. */
export async function switchAutomation(ctx: Ctx, id: string, enabled: boolean): Promise<Automation> {
  await inTx(ctx, async (tx) => {
    const row = await findRecord(tx, automations, id, true);
    requireOwnOrAny(tx, 'automation', 'edit', row.createdBy);
    if (row.enabled === enabled) return;
    if (enabled) requireAllowed(tx, row.actions);
    await tx.db.update(automations).set({ enabled }).where(eq(automations.id, id));
    await recordActivity(tx, { subjectType: 'automation', subjectId: id, verb: enabled ? 'switched_on' : 'switched_off' });
  });
  return fresh(ctx, id);
}

/** Leaves out links to what this person may not open. */
async function visibleRefs(ctx: Ctx, results: ActionResult[]): Promise<Set<string>> {
  const of = (type: 'workorder' | 'request') => results.flatMap((r) => (r.ref?.type === type ? [r.ref.id] : []));
  const orders = can(ctx, 'workorder.view') && of('workorder').length ? await ctx.db.select({ id: workorders.id }).from(workorders).where(and(scoped(ctx, workorders), inArray(workorders.id, of('workorder')))) : [];
  const asked = can(ctx, 'request.view') && of('request').length ? await ctx.db.select({ id: requests.id }).from(requests).where(and(scoped(ctx, requests), inArray(requests.id, of('request')))) : [];
  return new Set([...orders, ...asked].map((r) => r.id));
}

export async function listRuns(ctx: Ctx, id: string, { limit, offset }: ListParams): Promise<Page<AutomationRun>> {
  requirePermission(ctx, 'automation.view');
  await findRecord(ctx, automations, id);
  const where = eq(automationRuns.automationId, id);
  const rows = await ctx.db
    .select({ run: automationRuns, reading: meterReadings })
    .from(automationRuns)
    .innerJoin(meterReadings, eq(meterReadings.id, automationRuns.readingId))
    .where(where)
    .orderBy(desc(automationRuns.at), desc(meterReadings.seq))
    .limit(limit)
    .offset(offset);
  const meterOf = await metersById(ctx, rows.map((r) => r.reading.meterId));
  const seen = await visibleRefs(ctx, rows.flatMap((r) => r.run.results));
  return {
    items: rows.map(({ run, reading }) => {
      const { asset: _, ...meter } = meterOf.get(reading.meterId)!;
      const results = run.results.map((r) => ({ ...r, ref: r.ref && seen.has(r.ref.id) ? r.ref : null }));
      return { id: run.id, at: run.at, outcome: run.outcome, reason: run.reason, meter, value: reading.value, results };
    }),
    total: await ctx.db.$count(automationRuns, where),
  };
}
