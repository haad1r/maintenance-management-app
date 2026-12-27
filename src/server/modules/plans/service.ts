import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createPlan, Plan, updatePlan } from '../../../shared/contracts/plan';
import type { NamedMeter } from '../../../shared/contracts/procedure';
import type { Page } from '../../../shared/filters';
import { dateOf, fresh as freshProgress, planProblems, progressKey, skipTo, upcoming } from '../../../shared/planning';
import { addDays } from '../../../shared/recurrence';
import { asSystem, type Ctx, inTx, scoped } from '../../core/context';
import { createRecord, deleteRecord, findRecord, recordRefs, requireRecords, updateRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { linkedIds, setLinks } from '../../core/links';
import { linkFilter, listQuery, yesOrNo, type ListParams, type ListSpec } from '../../core/listing';
import { personRefs, teamRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { categories } from '../../db/schema/categories';
import { locations } from '../../db/schema/locations';
import { meters } from '../../db/schema/meters';
import { plans } from '../../db/schema/plans';
import { procedures } from '../../db/schema/procedures';
import { teams } from '../../db/schema/teams';
import { vendors } from '../../db/schema/vendors';
import { workorders } from '../../db/schema/workorders';
import { wallClock } from '../workorders/dates';
import { living } from '../workorders/repeat';
import { closePlan, type PlanRow, replan, runPlan, startState } from './schedule';

type Input = Omit<z.output<typeof updatePlan>, 'version'>;

const aimedAt = (field: 'assetId' | 'locationId') =>
  linkFilter((ids) => sql`exists (select 1 from jsonb_array_elements(${plans.targets}) as t where ${ids ? inArray(sql`t->>${sql.raw(`'${field}'`)}`, ids) : sql`t->>${sql.raw(`'${field}'`)} is not null`})`);

const spec: ListSpec<typeof plans> = {
  table: plans,
  searchable: [plans.name, plans.description],
  filters: { active: yesOrNo(() => eq(plans.active, true)), asset: aimedAt('assetId'), location: aimedAt('locationId') },
  sorts: { name: plans.name, createdAt: plans.createdAt, updatedAt: plans.updatedAt },
  defaultSort: 'name:asc',
};
const SHOWN_AHEAD = 12;

async function present(ctx: Ctx, rows: PlanRow[]): Promise<Plan[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const links = { person: await linkedIds(ctx, 'person', ids), team: await linkedIds(ctx, 'team', ids), category: await linkedIds(ctx, 'category', ids), vendor: await linkedIds(ctx, 'vendor', ids) };
  const all = (m: Map<string, string[]>) => [...m.values()].flat();
  const targets = rows.flatMap((r) => r.targets);
  const people = await personRefs(ctx, [...all(links.person), ...rows.map((r) => r.createdBy)]);
  // A team does not show that it was deleted, so it is left out.
  const teamsById = await teamRefs(ctx, [...(await living(ctx, teams, all(links.team)))]);
  const refs = {
    vendor: await recordRefs(ctx, vendors, all(links.vendor)),
    asset: await recordRefs(ctx, assets, targets.map((t) => t.assetId)),
    location: await recordRefs(ctx, locations, targets.map((t) => t.locationId)),
    procedure: await recordRefs(ctx, procedures, rows.flatMap((r) => r.intervals.map((i) => i.procedureId))),
  };
  const named = targets.flatMap((t) => t.meterId ?? []);
  const found = named.length ? await ctx.db.select().from(meters).where(and(eq(meters.organizationId, ctx.orgId), inArray(meters.id, named))) : [];
  const metersById = new Map(found.map((m): [string, NamedMeter] => [m.id, { id: m.id, name: m.name, unit: m.unit, deleted: m.deletedAt !== null }]));
  const chosen = all(links.category);
  const inUse = chosen.length ? await ctx.db.select().from(categories).where(and(eq(categories.organizationId, ctx.orgId), inArray(categories.id, chosen))) : [];
  const open = await ctx.db.select({ planId: workorders.planId, count: sql<number>`count(*)::int` }).from(workorders).where(and(scoped(ctx, workorders), ne(workorders.status, 'done'), inArray(workorders.planId, ids))).groupBy(workorders.planId);
  return rows.map((r) => {
    const live = r.active ? r.targets.filter((t) => !(refs.asset.get(t.assetId ?? '') ?? refs.location.get(t.locationId ?? ''))?.deleted) : [];
    const progress = (target: { id: string }, interval: { id: string }) => r.state[progressKey(target, interval)] ?? freshProgress(r.startDate);
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      active: r.active,
      mode: r.mode,
      startDate: r.startDate,
      horizonDays: r.horizonDays,
      startDaysBefore: r.startDaysBefore,
      priority: r.priority,
      estimatedMinutes: r.estimatedMinutes,
      targets: r.targets.map((t) => ({ id: t.id, asset: refs.asset.get(t.assetId ?? '') ?? null, location: refs.location.get(t.locationId ?? '') ?? null, meter: metersById.get(t.meterId ?? '') ?? null, startReading: t.startReading })),
      intervals: r.intervals.map(({ procedureId, ...i }) => ({ ...i, procedure: refs.procedure.get(procedureId ?? '') ?? null })),
      assignees: links.person.get(r.id)!.flatMap((id) => people.get(id) ?? []),
      teams: links.team.get(r.id)!.flatMap((id) => teamsById.get(id) ?? []),
      categories: links.category.get(r.id)!.flatMap((id) => inUse.filter((c) => c.id === id).map((c) => ({ id, name: c.name, deleted: c.deletedAt !== null, icon: c.icon, colour: c.colour }))),
      vendors: links.vendor.get(r.id)!.flatMap((id) => refs.vendor.get(id) ?? []),
      upcoming: live
        .flatMap((t) => upcoming(r.intervals, (id) => progress(t, { id }), SHOWN_AHEAD).map((u) => ({ targetId: t.id, ...u })))
        .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))
        .slice(0, SHOWN_AHEAD),
      usage: live.flatMap((t) => r.intervals.flatMap((i) => {
        const { baseline } = progress(t, i);
        return i.usage === null ? [] : [{ targetId: t.id, intervalId: i.id, at: baseline === null ? null : baseline + i.usage }];
      })),
      openWork: open.find((o) => o.planId === r.id)?.count ?? 0,
      createdBy: people.get(r.createdBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, plans, id)]))[0]!;

const columns = ({ assigneeIds, teamIds, categoryIds, vendorIds, ...rest }: Input) => rest;
const saveRelated = async (ctx: Ctx, id: string, input: Input): Promise<Changes> => ({
  ...(await setLinks(ctx, 'plan', id, 'person', 'assigneeIds', input.assigneeIds)),
  ...(await setLinks(ctx, 'plan', id, 'team', 'teamIds', input.teamIds)),
  ...(await setLinks(ctx, 'plan', id, 'category', 'categoryIds', input.categoryIds)),
  ...(await setLinks(ctx, 'plan', id, 'vendor', 'vendorIds', input.vendorIds)),
});

const MOST_EACH = 60;
const MOST_AT_ONCE = 200;
/** Refuses a plan that would make a flood of work orders at once. */
function checkAmount(ctx: Ctx, { mode, startDate, horizonDays = 14, targets, intervals }: Pick<PlanRow, 'mode' | 'startDate' | 'targets' | 'intervals'> & { horizonDays?: number | undefined }): void {
  const today = wallClock(ctx.now(), ctx.timeZone).date;
  const until = addDays(today, horizonDays);
  let each = 0;
  for (const i of intervals) {
    if (!i.time) continue;
    const start = skipTo(i.time, freshProgress(startDate), today);
    const most = mode === 'floating' || i.usage !== null ? 1 : MOST_EACH + 1;
    let count = 0;
    while (count < most && dateOf(i.time, start, count + 1) <= until) count++;
    if (count > MOST_EACH) throw invalid('horizonDays', `This would make more than ${MOST_EACH} work orders ahead for the same tasks. Choose fewer days.`);
    each += count;
  }
  if (each * targets.length > MOST_AT_ONCE) throw invalid('horizonDays', `This would make more than ${MOST_AT_ONCE} work orders at once. Choose fewer days, or split the plan.`);
}

type Parts = Pick<PlanRow, 'targets' | 'intervals'>;
async function check(ctx: Ctx, plan: Parameters<typeof checkAmount>[1], before: Parts = { targets: [], intervals: [] }): Promise<void> {
  const problems = planProblems(plan);
  if (problems.length) throw new AppError('invalid', 'Some parts of this plan need attention.', Object.fromEntries(problems));
  for (const [n, t] of plan.targets.entries()) {
    if (t.assetId) await requireRecords(ctx, assets, `targets.${n}.assetId`, [t.assetId], before.targets.flatMap((x) => x.assetId ?? []));
    if (t.locationId) await requireRecords(ctx, locations, `targets.${n}.assetId`, [t.locationId], before.targets.flatMap((x) => x.locationId ?? []));
    if (t.meterId) await requireRecords(ctx, meters, `targets.${n}.meterId`, [t.meterId], before.targets.flatMap((x) => x.meterId ?? []));
  }
  const had = before.intervals.flatMap((i) => i.procedureId ?? []);
  for (const [n, { procedureId }] of plan.intervals.entries()) {
    if (!procedureId || had.includes(procedureId)) continue;
    const found = await ctx.db.$count(procedures, and(scoped(ctx, procedures), isNotNull(procedures.publishedVersion), isNull(procedures.deletedAt), eq(procedures.id, procedureId)));
    if (!found) throw invalid(`intervals.${n}.procedureId`, 'This is no longer available. Choose another from the list.');
  }
}

export async function listPlans(ctx: Ctx, params: ListParams): Promise<Page<Plan>> {
  requirePermission(ctx, 'plan.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getPlan(ctx: Ctx, id: string): Promise<Plan> {
  requirePermission(ctx, 'plan.view');
  return fresh(ctx, id);
}

export async function addPlan(ctx: Ctx, input: z.output<typeof createPlan>): Promise<Plan> {
  const id = await inTx(ctx, async (tx) => {
    requirePermission(tx, 'plan.create');
    const whole = { mode: 'fixed' as const, ...columns(input), startDate: input.startDate, targets: input.targets, intervals: input.intervals } as PlanRow;
    const row = await createRecord(tx, 'plan', plans, { ...whole, state: await startState(tx, whole) }, async (inner) => {
      await check(inner, whole);
      checkAmount(inner, whole);
    }, (inner, made) => saveRelated(inner, made.id, input));
    await runPlan(asSystem(tx), row.id);
    return row.id;
  });
  return fresh(ctx, id);
}

export async function changePlan(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updatePlan>): Promise<Plan> {
  await inTx(ctx, async (tx) => {
    const before = await findRecord(tx, plans, id, true);
    const patch = columns(input);
    const after = await updateRecord(tx, 'plan', plans, id, version, patch, async (inner) => {
      const whole = { ...before, ...(Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<PlanRow>) };
      await check(inner, whole, before);
      // One more day may have come within reach since it was saved, which is no reason to refuse a pause or a new name.
      const amount = (p: PlanRow) => [p.mode, p.startDate, p.horizonDays, p.targets, p.intervals.map((i) => [i.id, i.time, i.usage])];
      if (!isDeepStrictEqual(amount(whole), amount(before))) checkAmount(inner, whole);
      return saveRelated(inner, id, input);
    });
    await replan(tx, before, after);
  });
  return fresh(ctx, id);
}

/** Work that people have begun, and what is due by now, stays. */
export const removePlan = (ctx: Ctx, id: string): Promise<void> => deleteRecord(ctx, 'plan', plans, id, (tx) => closePlan(tx, id));
