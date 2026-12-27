import { isDeepStrictEqual } from 'node:util';
import { and, asc, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { valueText } from '../../../shared/meters';
import { checkUsage, dateOf, fresh, type PlanInterval, type PlanTarget, type Progress, progressKey, skipMissed, skipTo } from '../../../shared/planning';
import { addDays, daysBetween } from '../../../shared/recurrence';
import { recordActivity } from '../../core/activity';
import { asSystem, type Ctx, scoped } from '../../core/context';
import { linkedIds } from '../../core/links';
import { personRefs } from '../../core/people';
import { activity } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { categories } from '../../db/schema/categories';
import { locations } from '../../db/schema/locations';
import { meterReadings, meters } from '../../db/schema/meters';
import { plans } from '../../db/schema/plans';
import { procedures, procedureVersions } from '../../db/schema/procedures';
import { teams } from '../../db/schema/teams';
import { vendors } from '../../db/schema/vendors';
import { workorders } from '../../db/schema/workorders';
import { latestReading, type MeterRow, type ReadingRow } from '../meters/readings';
import { combinedVersion } from '../procedures/service';
import { wallClock } from '../workorders/dates';
import { nextVersionId } from '../workorders/procedure';
import { living } from '../workorders/repeat';
import { insertWorkOrder, removeWorkOrder } from '../workorders/service';

export type PlanRow = typeof plans.$inferSelect;
type WorkOrder = typeof workorders.$inferSelect;
type State = PlanRow['state'];

const todayOf = (ctx: Ctx) => wallClock(ctx.now(), ctx.timeZone).date;
const save = (tx: Ctx, plan: PlanRow, state: State) => (isDeepStrictEqual(state, plan.state) ? undefined : tx.db.update(plans).set({ state }).where(eq(plans.id, plan.id)));
/** Whether the next one waits until the last is done. Only plain dates on a fixed calendar do not wait. */
const oneAtATime = (plan: Pick<PlanRow, 'mode'>, i: PlanInterval) => plan.mode === 'floating' || i.usage !== null;

/** Whether tasks by date wait for this open work, when counting from the last time. Work by usage only holds back its own. */
const holdsBack = (open: WorkOrder[], i: PlanInterval) => open.some((w) => !w.planByUsage || w.planIntervals?.includes(i.id));

const worksOf = (tx: Ctx, planId: string, more = sql`true`): Promise<WorkOrder[]> =>
  tx.db.select().from(workorders).where(and(eq(workorders.organizationId, tx.orgId), isNull(workorders.deletedAt), eq(workorders.planId, planId), more)).orderBy(asc(workorders.planDue), asc(workorders.number));

/** The last reading of a target's meter. Null when there is none, or the meter is gone. */
async function readingFor(tx: Ctx, target: PlanTarget): Promise<{ meter: MeterRow; last: ReadingRow | null } | null> {
  if (!target.meterId) return null;
  const [meter] = await tx.db.select().from(meters).where(and(scoped(tx, meters), eq(meters.id, target.meterId)));
  return meter ? { meter, last: await latestReading(tx, meter.id) } : null;
}

/** Takes back what a reading did that has since been removed. */
async function withoutRemoved(tx: Ctx, state: State): Promise<State> {
  const named = Object.values(state).flatMap((p) => p.undo?.reading ?? []);
  if (!named.length) return state;
  const removed = new Set((await tx.db.select({ id: meterReadings.id }).from(meterReadings).where(and(inArray(meterReadings.id, named), isNotNull(meterReadings.deletedAt)))).map((r) => r.id));
  return Object.fromEntries(Object.entries(state).map(([key, p]) => [key, p.undo && removed.has(p.undo.reading) ? { ...p, baseline: p.undo.baseline, undo: null } : p]));
}

/** Where everything starts when a plan is made. */
export async function startState(tx: Ctx, plan: Pick<PlanRow, 'startDate' | 'targets' | 'intervals'>): Promise<State> {
  const state: State = {};
  for (const t of plan.targets) {
    const last = (await readingFor(tx, t))?.last;
    for (const i of plan.intervals) {
      const start = fresh(plan.startDate, i.usage === null ? null : (t.startReading ?? last?.value ?? null));
      // Nothing that was due before the plan existed is made.
      state[progressKey(t, i)] = i.time ? skipTo(i.time, start, todayOf(tx)) : start;
    }
  }
  return state;
}

/** Open work that is due later and that nobody has done anything with, or added sub-work to. */
async function removeUntouched(tx: Ctx, planId: string): Promise<WorkOrder[]> {
  const touched = sql`exists (select 1 from ${activity} where ${activity.subjectType} = 'workorder' and ${activity.subjectId} = ${workorders.id} and (${activity.actorId} is not null or ${activity.guestName} is not null))`;
  const hasSubs = sql`exists (select 1 from workorders as sub where sub.parent_id = ${workorders.id} and sub.deleted_at is null)`;
  const removed = await worksOf(tx, planId, and(eq(workorders.status, 'open'), sql`${workorders.dueDate} > ${todayOf(tx)}::date`, sql`not ${touched}`, sql`not ${hasSubs}`));
  for (const w of removed) await removeWorkOrder(tx, w.id);
  return removed;
}

const schedule = ({ mode, startDate, targets, intervals }: PlanRow) => ({ mode, startDate, targets, intervals: intervals.map(({ id, time, usage }) => ({ id, time, usage })) });

/** After a plan was saved: starts again where its schedule changed, and keeps count everywhere else. */
export async function replan(ctx: Ctx, before: PlanRow, after: PlanRow): Promise<void> {
  const tx = asSystem(ctx);
  const today = todayOf(tx);
  const state = { ...after.state };
  if (!isDeepStrictEqual(schedule(before), schedule(after))) {
    const removed = await removeUntouched(tx, after.id);
    const begun = await startState(tx, after);
    for (const key of Object.keys(state)) if (!begun[key]) delete state[key];
    for (const t of after.targets) {
      const oldTarget = before.targets.find((x) => x.id === t.id && x.assetId === t.assetId && x.locationId === t.locationId);
      for (const i of after.intervals) {
        const key = progressKey(t, i);
        const old = oldTarget && before.state[key];
        const was = before.intervals.find((x) => x.id === i.id);
        let next = begun[key]!;
        if (old && was?.time && i.time && before.mode === after.mode && before.startDate === after.startDate) {
          const back = removed.some((w) => w.planTargetId === t.id && w.planIntervals?.includes(i.id)) ? 1 : 0;
          if (isDeepStrictEqual(was.time, i.time)) {
            // Those made ahead are made again, apart from the ones that people kept.
            next = { ...next, anchor: old.anchor, count: oneAtATime(before, was) && oneAtATime(after, i) ? old.count - back : 0 };
          } else if (after.mode === 'floating') {
            // Another period counts from the last time it was done.
            next = { ...next, ...fresh(dateOf(was.time, old, -back)) };
          }
        }
        if (old && was && was.usage !== null && i.usage !== null && oldTarget.meterId === t.meterId && oldTarget.startReading === t.startReading) next = { ...next, baseline: old.baseline, undo: old.undo };
        state[key] = next;
      }
    }
  }
  const open = await worksOf(tx, after.id, ne(workorders.status, 'done'));
  // Dates that went by before a change or during a pause are not caught up. Those that wait for open work move along once that is done.
  for (const t of after.targets) for (const i of after.intervals) {
    const key = progressKey(t, i);
    if (i.time && !(after.mode === 'floating' && holdsBack(open.filter((w) => w.planTargetId === t.id), i)) && (!before.active || state[key] !== after.state[key])) state[key] = skipTo(i.time, state[key]!, today);
  }
  await save(tx, after, state);
  await runPlan(tx, after.id);
}

export const closePlan = async (ctx: Ctx, id: string): Promise<void> => void (await removeUntouched(asSystem(ctx), id));

interface ToMake {
  target: PlanTarget;
  due: string;
  ids: Set<string>;
  /** The reading that made it due. */
  because: string;
}

async function bringForward(tx: Ctx, wo: WorkOrder, today: string): Promise<void> {
  if (wo.dueDate !== null && wo.dueDate <= today) return;
  const startDate = wo.startDate && wo.startDate > today ? today : wo.startDate;
  await tx.db.update(workorders).set({ planByUsage: true, dueDate: today, dueTime: null, startDate, ...(startDate === today ? { startTime: null } : {}), updatedAt: tx.now(), version: wo.version + 1 }).where(eq(workorders.id, wo.id));
  await recordActivity(tx, { subjectType: 'workorder', subjectId: wo.id, verb: 'updated', changes: { dueDate: { from: wo.dueDate, to: today } } });
}

/** One version that asks everything these intervals ask. A deleted procedure keeps its last questions. */
async function questionsFor(tx: Ctx, plan: PlanRow, intervals: PlanInterval[]): Promise<string | null> {
  const parts: { id: string; title: string; versionId: string }[] = [];
  for (const i of intervals) {
    if (!i.procedureId) continue;
    const [last] = await tx.db.select({ id: procedureVersions.id }).from(procedureVersions).innerJoin(procedures, eq(procedures.id, procedureVersions.procedureId))
      .where(and(eq(procedures.organizationId, tx.orgId), eq(procedures.id, i.procedureId))).orderBy(sql`${procedureVersions.number} desc`).limit(1);
    const versionId = last && (await nextVersionId(tx, last.id));
    if (versionId) parts.push({ id: i.id, title: i.title, versionId });
  }
  if (parts.length < 2) return parts[0]?.versionId ?? null;
  return combinedVersion(tx, `${plan.id}:${parts.map((p) => p.id).sort().join()}`, parts.map((p) => p.title).join(', ').slice(0, 200), parts);
}

/** What every work order of a plan is given. People who have left and deleted records are dropped. */
async function commonOf(tx: Ctx, plan: PlanRow) {
  const of = async (type: 'person' | 'team' | 'category' | 'vendor') => (await linkedIds(tx, type, [plan.id])).get(plan.id)!;
  const people = await personRefs(tx, await of('person'));
  return {
    workType: 'preventive' as const,
    priority: plan.priority,
    estimatedMinutes: plan.estimatedMinutes,
    assigneeIds: [...people.values()].filter((p) => p.active).map((p) => p.id),
    teamIds: [...(await living(tx, teams, await of('team')))],
    categoryIds: [...(await living(tx, categories, await of('category')))],
    vendorIds: [...(await living(tx, vendors, await of('vendor')))],
  };
}

async function makeWork(tx: Ctx, plan: PlanRow, common: Awaited<ReturnType<typeof commonOf>>, { target, due, ids, because }: ToMake, assetPlace: string | null): Promise<void> {
  const intervals = plan.intervals.filter((i) => ids.has(i.id));
  const tasks = intervals.filter((i) => i.description).map((i) => (intervals.length > 1 ? `${i.title}\n${i.description}` : i.description));
  const locationId = target.locationId ?? assetPlace;
  await insertWorkOrder(tx, {
    ...common,
    title: `${plan.name}: ${intervals.map((i) => i.title).join(', ')}`.slice(0, 250),
    description: [plan.description, ...tasks, because].filter(Boolean).join('\n\n').slice(0, 10_000),
    ...(target.assetId ? { assetId: target.assetId } : {}),
    ...(locationId ? { locationId } : {}),
    dueDate: due,
    ...(plan.startDaysBefore ? { startDate: addDays(due, -plan.startDaysBefore) } : {}),
  }, { planId: plan.id, planTargetId: target.id, planIntervals: intervals.map((i) => i.id), planDue: due, planByUsage: because !== '', procedureVersionId: await questionsFor(tx, plan, intervals) });
}

/** Makes what has come due or falls within the days ahead. Running it again makes nothing more. Call inside `inTx`, as the system. */
export async function runPlan(tx: Ctx, id: string): Promise<void> {
  const [plan] = await tx.db.select().from(plans).where(and(scoped(tx, plans), eq(plans.id, id), eq(plans.active, true)));
  if (!plan) return;
  const today = todayOf(tx);
  const until = addDays(today, plan.horizonDays);
  const state = { ...(await withoutRemoved(tx, plan.state)) };
  const works = await worksOf(tx, id, or(ne(workorders.status, 'done'), gte(workorders.planDue, today))!);
  const liveAssets = await living(tx, assets, plan.targets.map((t) => t.assetId));
  const liveLocations = await living(tx, locations, plan.targets.map((t) => t.locationId));
  const toMake: ToMake[] = [];

  for (const target of plan.targets) {
    if (target.assetId ? !liveAssets.has(target.assetId) : !liveLocations.has(target.locationId!)) continue;
    const mine = works.filter((w) => w.planTargetId === target.id);
    const open = mine.filter((w) => w.status !== 'done');
    const openFor = (i: PlanInterval) => open.find((w) => w.planIntervals?.includes(i.id));
    const days = new Map<string, ToMake>();
    const add = (due: string, i: PlanInterval, because = '') => {
      const day = days.get(due) ?? { target, due, ids: new Set<string>(), because: '' };
      day.ids.add(i.id);
      day.because ||= because;
      days.set(due, day);
    };
    const floating = plan.mode === 'floating';
    const read = await readingFor(tx, target);

    for (const i of plan.intervals) {
      const key = progressKey(target, i);
      const ahead = openFor(i);
      if (i.usage === null || !read?.last) continue;
      const { progress, due } = checkUsage(i.usage, state[key]!, target.startReading, read.last);
      state[key] = progress;
      if (!due) continue;
      if (ahead) await bringForward(tx, ahead, today);
      else add(today, i, `${read.meter.name}: ${valueText(read.last.value, read.meter.unit)}`);
      // The time counts from today as well. When counting from the last time, that happens once this is done.
      if (i.time && !(floating && ahead)) state[key] = { ...progress, anchor: today, count: 0 };
    }

    const timed = plan.intervals.filter((i) => i.time);
    const missed = (i: PlanInterval): Progress => skipMissed(i.time!, state[progressKey(target, i)]!, today);
    if (floating) {
      const next = timed.filter((i) => !holdsBack(open, i) && !days.get(today)?.ids.has(i.id)).map((i) => ({ i, p: missed(i), date: dateOf(i.time!, missed(i)) }));
      const take = (due: string, some: typeof next) => {
        for (const { i, p, date } of some) {
          state[progressKey(target, i)] = { ...p, anchor: addDays(p.anchor, daysBetween(date, due)), count: p.count + 1 };
          add(due, i);
        }
      };
      // What has come due joins work that a reading makes today.
      if (days.size) take(today, next.filter((x) => x.date <= today));
      const rest = days.size ? next.filter((x) => x.date > today) : next;
      const first = rest.map((x) => x.date).sort()[0];
      if (first !== undefined && first <= until) take(first, rest.filter((x) => x.date === first || x.date <= today));
    } else {
      for (const i of timed) {
        const key = progressKey(target, i);
        const single = i.usage !== null;
        if (single && (openFor(i) || days.get(today)?.ids.has(i.id))) {
          // What is open stands for the dates that pass meanwhile.
          while (dateOf(i.time!, state[key]!) <= today) state[key] = { ...state[key]!, count: state[key]!.count + 1 };
          continue;
        }
        let p = missed(i);
        for (let date = dateOf(i.time!, p); date <= until; date = dateOf(i.time!, p)) {
          p = { ...p, count: p.count + 1 };
          if (mine.some((w) => w.planDue === date && w.planIntervals?.includes(i.id))) continue;
          add(date, i);
          if (single) break;
        }
        state[key] = p;
      }
    }
    toMake.push(...days.values());
  }

  await save(tx, plan, state);
  if (!toMake.length) return;
  const common = await commonOf(tx, plan);
  const placed = liveAssets.size ? await tx.db.select({ id: assets.id, locationId: assets.locationId }).from(assets).where(inArray(assets.id, [...liveAssets])) : [];
  const places = await living(tx, locations, placed.map((a) => a.locationId));
  toMake.sort((x, y) => (x.due < y.due ? -1 : x.due > y.due ? 1 : 0));
  for (const m of toMake) {
    const place = placed.find((a) => a.id === m.target.assetId)?.locationId ?? null;
    await makeWork(tx, plan, common, m, place && places.has(place) ? place : null);
  }
}

/** After the readings of a meter changed. */
export async function runPlansOn(ctx: Ctx, meterId: string): Promise<void> {
  const tx = asSystem(ctx);
  const found = await tx.db.select({ id: plans.id }).from(plans).where(and(scoped(tx, plans), eq(plans.active, true), sql`${plans.targets} @> ${JSON.stringify([{ meterId }])}::jsonb`));
  for (const { id } of found) await runPlan(tx, id);
}

/** The first time work of a plan is done, the plan counts on from there. */
export async function settlePlanWork(ctx: Ctx, wo: WorkOrder): Promise<void> {
  if (!wo.planId || wo.planSettled) return;
  const tx = asSystem(ctx);
  await tx.db.update(workorders).set({ planSettled: true }).where(eq(workorders.id, wo.id));
  const [plan] = await tx.db.select().from(plans).where(and(scoped(tx, plans), eq(plans.id, wo.planId)));
  const target = plan?.targets.find((t) => t.id === wo.planTargetId);
  if (!plan || !target) return;
  const floating = plan.mode === 'floating';
  const late = floating ? daysBetween(wo.planDue!, todayOf(tx)) : 0;
  const others = wo.planByUsage ? [] : await worksOf(tx, plan.id, and(ne(workorders.status, 'done'), ne(workorders.id, wo.id), eq(workorders.planTargetId, target.id)));
  const last = (await readingFor(tx, target))?.last;
  const state = { ...plan.state };
  const isDone = (i: PlanInterval) => !!wo.planIntervals?.includes(i.id);
  const moves = (i: PlanInterval) => isDone(i) || (!wo.planByUsage && !others.some((w) => w.planIntervals?.includes(i.id)));
  // Counting afresh from today is exact. With tasks that were not done now, moving all by the same days keeps them together.
  const afresh = late !== 0 && plan.intervals.every((i) => !i.time || !moves(i) || isDone(i));
  for (const i of plan.intervals) {
    const key = progressKey(target, i);
    const p = state[key];
    if (!p) continue;
    const done = isDone(i);
    const times = !moves(i) ? {} : afresh ? { anchor: todayOf(tx), count: 0 } : { anchor: addDays(p.anchor, late) };
    const restarts = done && i.usage !== null && (floating || i.time !== null) && last;
    state[key] = { ...p, ...times, ...(restarts ? { baseline: last.value } : {}), ...(done ? { undo: null } : {}) };
  }
  await save(tx, plan, state);
  await runPlan(tx, plan.id);
}
