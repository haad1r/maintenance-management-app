import { isDeepStrictEqual } from 'node:util';
import { and, asc, eq, inArray, or, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type {
  BulkResult,
  bulkWorkOrders,
  CalendarPage,
  calendarRange,
  createWorkOrder,
  TodoGroup,
  TodoGroupKey,
  updateWorkOrder,
  WorkOrder,
  WorkOrderRef,
  WorkOrderStatus,
} from '../../../shared/contracts/workorder';
import type { Page } from '../../../shared/filters';
import { emptyFields } from '../../../shared/template';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, updateRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { publish } from '../../core/events';
import { linkedIds, setLinks } from '../../core/links';
import { listQuery, type ListParams } from '../../core/listing';
import { personRefs, teamRefs } from '../../core/people';
import { requireOwnOrAny, requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { requestAudience } from '../../core/visibility';
import type { Changes } from '../../db/schema/activity';
import { assets } from '../../db/schema/assets';
import { automations } from '../../db/schema/automations';
import { categories } from '../../db/schema/categories';
import { customers } from '../../db/schema/customers';
import { locations } from '../../db/schema/locations';
import { plans } from '../../db/schema/plans';
import { quotes } from '../../db/schema/quotes';
import { requests } from '../../db/schema/requests';
import { teams } from '../../db/schema/teams';
import { templates } from '../../db/schema/templates';
import { vendors } from '../../db/schema/vendors';
import { workorders } from '../../db/schema/workorders';
import { unreadAmong } from '../comments/unread';
import { filesOf, linkFiles } from '../files/service';
import { assignedPeople, tellAssigned, tellStatus } from '../notifications/about';
import { lacksPlanned, plannedOf, setPlanned } from '../parts/planned';
import { settlePlanWork } from '../plans/schedule';
import { ordered, requireOrderable } from '../quotes/service';
import { approveRequest, ownersOf, requireUndecided } from '../requests/service';
import { emailAsker } from '../requests/updates';
import { activeShares } from '../shares/active';
import { templateFor } from '../templates/service';
import { putAllBack, stopTimers, stopTimersOfOthers } from './costs';
import { isOverdue } from './dates';
import { nextNumber } from '../../core/numbers';
import { requireFilledIn, setProcedure, versionsById } from './procedure';
import { onCalendar, spec, todoGroups } from './query';
import { createNext, futureWorkOrders, living, subsOf } from './repeat';

type Row = typeof workorders.$inferSelect;
type Input = Omit<z.output<typeof updateWorkOrder>, 'version'>;

const CALENDAR_LIMIT = 2000;

async function detailsOf<T extends typeof assets | typeof categories>(ctx: Ctx, table: T, ids: string[]): Promise<Map<string, T['$inferSelect']>> {
  if (!ids.length) return new Map();
  const rows = await ctx.db.select().from(table as typeof assets).where(inArray(table.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r as T['$inferSelect']]));
}

async function present(ctx: Ctx, rows: Row[]): Promise<WorkOrder[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const links = {
    person: await linkedIds(ctx, 'person', ids),
    team: await linkedIds(ctx, 'team', ids),
    category: await linkedIds(ctx, 'category', ids),
    vendor: await linkedIds(ctx, 'vendor', ids),
  };
  const all = (m: Map<string, string[]>) => [...m.values()].flat();
  const people = await personRefs(ctx, [...all(links.person), ...rows.flatMap((r) => [r.createdBy, r.completedBy])]);
  const teamsById = await teamRefs(ctx, all(links.team));
  const vendorsById = await recordRefs(ctx, vendors, all(links.vendor));
  const asked = await ctx.db.select({ id: requests.id, number: requests.number, workorderId: requests.workorderId, createdBy: requests.createdBy, contact: requests.contact }).from(requests).where(inArray(requests.workorderId, ids));
  const agreed = await ctx.db.select({ id: quotes.id, number: quotes.number, workorderId: quotes.workorderId }).from(quotes).where(and(scoped(ctx, quotes), inArray(quotes.workorderId, ids)));
  const quoteOf = new Map(agreed.map(({ workorderId, ...q }) => [workorderId, q]));
  const askers = await personRefs(ctx, asked.map((r) => r.createdBy));
  const requestOf = new Map(asked.map((r) => [r.workorderId, { id: r.id, number: r.number, by: askers.get(r.createdBy ?? '')?.name ?? r.contact }]));
  const locationsById = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const categoriesById = await detailsOf(ctx, categories, all(links.category));
  const assetsById = await detailsOf(ctx, assets, rows.flatMap((r) => r.assetId ?? []));
  const files = await filesOf(ctx, 'workorder', ids);
  const versions = await versionsById(ctx, rows.map((r) => r.procedureVersionId));
  const templatesById = await recordRefs(ctx, templates, rows.map((r) => r.templateId));
  const automationsById = await recordRefs(ctx, automations, rows.map((r) => r.automationId));
  const customersById = await recordRefs(ctx, customers, rows.map((r) => r.customerId));
  const plansById = await recordRefs(ctx, plans, rows.map((r) => r.planId));
  const named = rows.flatMap((r) => [r.parentId, r.correctiveOf]).filter((id) => id !== null);
  const related = await ctx.db
    .select({ id: workorders.id, number: workorders.number, title: workorders.title, status: workorders.status, parentId: workorders.parentId })
    .from(workorders)
    .where(and(scoped(ctx, workorders), or(inArray(workorders.parentId, ids), named.length ? inArray(workorders.id, named) : undefined)))
    .orderBy(asc(workorders.number));
  const toRef = ({ parentId, ...ref }: (typeof related)[number]): WorkOrderRef => ref;
  const followers = await ctx.db
    .select({ id: workorders.id, number: workorders.number, previousId: workorders.previousId })
    .from(workorders)
    .where(and(scoped(ctx, workorders), inArray(workorders.previousId, ids)));
  const nextOf = new Map(followers.map(({ previousId, ...next }) => [previousId, next]));
  const planned = await plannedOf(ctx, ids);
  const lacking = new Set((await ctx.db.select({ id: workorders.id }).from(workorders).where(and(inArray(workorders.id, ids), lacksPlanned()))).map((r) => r.id));
  const unread = await unreadAmong(ctx, ids);
  const shared = await activeShares(ctx, ids);
  return rows.map((r) => {
    const parent = related.find((w) => w.id === r.parentId);
    const source = related.find((w) => w.id === r.correctiveOf);
    const procedure = versions.get(r.procedureVersionId ?? '');
    const asset = assetsById.get(r.assetId ?? '');
    return {
      id: r.id,
      number: r.number,
      title: r.title,
      description: r.description,
      status: r.status,
      priority: r.priority,
      workType: r.workType,
      location: locationsById.get(r.locationId ?? '') ?? null,
      asset: asset ? { id: asset.id, name: asset.name, deleted: asset.deletedAt !== null, status: asset.status, criticality: asset.criticality } : null,
      assignees: links.person.get(r.id)!.flatMap((id) => people.get(id) ?? []),
      teams: links.team.get(r.id)!.flatMap((id) => teamsById.get(id) ?? []),
      estimatedMinutes: r.estimatedMinutes,
      dueDate: r.dueDate,
      dueTime: r.dueTime,
      startDate: r.startDate,
      startTime: r.startTime,
      recurrence: r.recurrence,
      next: nextOf.get(r.id) ?? null,
      request: requestOf.get(r.id) ?? null,
      quote: quoteOf.get(r.id) ?? null,
      correctiveOf: source ? toRef(source) : null,
      procedure: procedure ? { id: procedure.version.procedureId, name: procedure.name, deleted: procedure.deletedAt !== null, version: procedure.version.number } : null,
      template: templatesById.get(r.templateId ?? '') ?? null,
      automation: automationsById.get(r.automationId ?? '') ?? null,
      plan: plansById.get(r.planId ?? '') ?? null,
      parent: parent ? toRef(parent) : null,
      subs: related.filter((w) => w.parentId === r.id).map(toRef),
      overdue: isOverdue(r, ctx.now(), ctx.timeZone),
      unread: unread.has(r.id),
      shared: shared.has(r.id),
      categories: links.category.get(r.id)!.flatMap((id) => {
        const c = categoriesById.get(id);
        return c ? [{ id, name: c.name, deleted: c.deletedAt !== null, icon: c.icon, colour: c.colour }] : [];
      }),
      vendors: links.vendor.get(r.id)!.flatMap((id) => vendorsById.get(id) ?? []),
      customer: customersById.get(r.customerId ?? '') ?? null,
      parts: planned.get(r.id)!,
      partsAvailable: planned.get(r.id)!.length ? !lacking.has(r.id) : null,
      ...files.get(r.id)!,
      createdBy: people.get(r.createdBy ?? '') ?? null,
      completedAt: r.completedAt,
      completedBy: people.get(r.completedBy ?? '') ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      version: r.version,
    };
  });
}

const one = async (ctx: Ctx, row: Row) => (await present(ctx, [row]))[0]!;

type Dates = Pick<Row, 'dueDate' | 'dueTime' | 'startDate' | 'startTime' | 'recurrence'>;
const NO_DATES: Dates = { dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null };

function checkDates(d: Dates) {
  if (d.dueTime && !d.dueDate) throw invalid('dueDate', 'Choose a due date to go with the time.');
  if (d.startTime && !d.startDate) throw invalid('startDate', 'Choose a start date to go with the time.');
  if (d.recurrence && !d.dueDate) throw invalid('dueDate', 'Repeating work needs a due date.');
  if (!d.dueDate || !d.startDate) return;
  const sameDayLater = d.startDate === d.dueDate && d.startTime && d.dueTime && d.startTime > d.dueTime;
  if (d.startDate > d.dueDate || sameDayLater) throw invalid('startDate', 'The start must be before the due date.');
}

/** Table columns only. Removing a date removes its time too. */
function columns({ assigneeIds, teamIds, categoryIds, vendorIds, procedureId, parts, pictures, files, ...rest }: Input) {
  return {
    ...rest,
    ...(rest.dueDate === null ? { dueTime: null } : {}),
    ...(rest.startDate === null ? { startTime: null } : {}),
  };
}

const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

async function check(ctx: Ctx, before: Dates & Pick<Row, 'locationId' | 'assetId' | 'customerId' | 'parentId'>, input: Input): Promise<Changes> {
  if (input.recurrence && before.parentId) throw invalid('recurrence', 'Only the main work order can repeat.');
  checkDates({ ...before, ...defined(columns(input)) });
  return {
    ...(await changeReference(ctx, locations, 'locationId', before.locationId, input.locationId)),
    ...(await changeReference(ctx, assets, 'assetId', before.assetId, input.assetId)),
    ...(await changeReference(ctx, customers, 'customerId', before.customerId, input.customerId)),
  };
}

const saveRelated = async (ctx: Ctx, { id, ...before }: Pick<Row, 'id' | 'status' | 'procedureVersionId'>, input: Input): Promise<Changes> => ({
  ...(await setProcedure(ctx, { id, ...before }, input.procedureId)),
  ...(await setLinks(ctx, 'workorder', id, 'person', 'assigneeIds', input.assigneeIds)),
  ...(await setLinks(ctx, 'workorder', id, 'team', 'teamIds', input.teamIds)),
  ...(await setLinks(ctx, 'workorder', id, 'category', 'categoryIds', input.categoryIds)),
  ...(await setLinks(ctx, 'workorder', id, 'vendor', 'vendorIds', input.vendorIds)),
  ...(await setPlanned(ctx, id, input.parts)),
  ...(await linkFiles(ctx, 'workorder', id, input)),
});

export async function listWorkOrders(ctx: Ctx, params: ListParams, where?: SQL): Promise<Page<WorkOrder>> {
  requirePermission(ctx, 'workorder.view');
  const { items, total } = await listQuery(ctx, where ? { ...spec, where } : spec, params);
  return { items: await present(ctx, items), total };
}

/** With `group`, only that group is returned, for loading more of it. */
export async function todoList(ctx: Ctx, tab: 'todo' | 'done', params: ListParams, group?: TodoGroupKey): Promise<{ groups: TodoGroup[] }> {
  requirePermission(ctx, 'workorder.view');
  const wanted = Object.entries(tab === 'done' ? { done: eq(workorders.status, 'done') } : todoGroups(ctx));
  const groups: TodoGroup[] = [];
  for (const [key, where] of wanted) {
    if (group && group !== key) continue;
    const sort = params.sort ?? (tab === 'done' ? 'completedAt:desc' : 'priority:desc');
    const { items, total } = await listQuery(ctx, { ...spec, where }, { ...params, sort });
    groups.push({ key: key as TodoGroupKey, total, items: await present(ctx, items) });
  }
  return { groups };
}

export async function calendar(ctx: Ctx, { from, to }: z.output<typeof calendarRange>, params: ListParams): Promise<CalendarPage> {
  requirePermission(ctx, 'workorder.view');
  const page = { ...params, sort: 'dueDate:asc', limit: CALENDAR_LIMIT, offset: 0 };
  const { items, total } = await listQuery(ctx, { ...spec, where: onCalendar(from, to) }, page);
  return { items: await present(ctx, items), total, future: await futureWorkOrders(ctx, { from, to }, params) };
}

export async function getWorkOrder(ctx: Ctx, id: string): Promise<WorkOrder> {
  requirePermission(ctx, 'workorder.view');
  return one(ctx, await findRecord(ctx, workorders, id));
}

/**
 * A limited person can save a change that hides the work order from them, such as assigning it away.
 * They still see the result of that one save.
 */
const afterSaving = async (ctx: Ctx, id: string) => {
  const everything: Ctx = { ...ctx, visibility: 'full' };
  return one(ctx, await findRecord(everything, workorders, id));
};

/** What a sub-work order takes from its parent unless told otherwise. A date given here stands without the parent's time. */
async function fromParent(ctx: Ctx, parentId: string, input: Input): Promise<Input> {
  const parent = await findRecord(ctx, workorders, parentId, true);
  if (parent.parentId) throw invalid('parentId', 'A sub-work order cannot have its own.');
  if (parent.status === 'done') throw invalid('parentId', 'Reopen the main work order before adding to it.');
  const linked = async (type: 'person' | 'team' | 'category' | 'vendor') => (await linkedIds(ctx, type, [parentId])).get(parentId)!;
  const active = await personRefs(ctx, await linked('person'));
  return {
    customerId: parent.customerId && (await living(ctx, customers, [parent.customerId])).has(parent.customerId) ? parent.customerId : null,
    workType: parent.workType,
    priority: parent.priority,
    ...(input.dueDate === undefined ? { dueDate: parent.dueDate, dueTime: parent.dueTime } : {}),
    ...(input.startDate === undefined ? { startDate: parent.startDate, startTime: parent.startTime } : {}),
    assigneeIds: [...active.values()].filter((p) => p.active).map((p) => p.id),
    teamIds: [...(await living(ctx, teams, await linked('team')))],
    categoryIds: [...(await living(ctx, categories, await linked('category')))],
    vendorIds: [...(await living(ctx, vendors, await linked('vendor')))],
    ...defined(input),
  };
}

/** What was not given comes from the template. */
async function fromTemplate(ctx: Ctx, id: string, input: Input): Promise<Input> {
  const { values, required } = await templateFor(ctx, id);
  const filled = { ...values, ...defined(input) };
  const errors = emptyFields(required, filled, 'Required');
  if (Object.keys(errors).length) throw new AppError('invalid', 'This template asks for more to be filled in.', errors);
  return filled;
}

/** Checks that the other work order has a procedure with this field. */
async function correctiveColumns(ctx: Ctx, of: z.output<typeof createWorkOrder>['correctiveOf']) {
  if (!of) return {};
  const source = await findRecord(ctx, workorders, of.workOrderId, true);
  const version = (await versionsById(ctx, [source.procedureVersionId])).get(source.procedureVersionId ?? '')?.version;
  if (!version || (of.fieldId !== null && !version.items.some((i) => i.id === of.fieldId))) throw invalid('correctiveOf', 'The other work order has no such field.');
  return { correctiveOf: source.id, correctiveField: of.fieldId };
}

/** Whoever asked through their own portal, or else whose asset or location it is. */
async function customerFor(ctx: Ctx, requestId: string | undefined, { assetId = null, locationId = null }: Input): Promise<string | null> {
  const portalId = requestId ? (await findRecord(ctx, requests, requestId)).portalId : null;
  return (await ownersOf(ctx, [{ id: '', portalId, assetId, locationId }])).get('')?.id ?? null;
}

type Origin = Pick<Row, 'automationId' | 'templateId' | 'planId' | 'planTargetId' | 'planIntervals' | 'planDue' | 'planByUsage' | 'procedureVersionId'>;

/** `origin` is what the app itself made it from, with nothing left to fill in. */
export function insertWorkOrder(ctx: Ctx, { parentId, requestId: asked, quoteId, correctiveOf, templateId, ...own }: z.output<typeof createWorkOrder>, origin: Partial<Origin> = {}): Promise<Row> {
  requirePermission(ctx, 'workorder.create');
  return inTx(ctx, async (tx) => {
    const quote = quoteId ? await requireOrderable(tx, quoteId) : null;
    const requestId = asked ?? quote?.requestId ?? undefined;
    if (requestId) await requireUndecided(tx, requestId);
    const given = templateId ? await fromTemplate(tx, templateId, own) : own;
    const all = parentId ? await fromParent(tx, parentId, given) : given;
    const input = { ...all, customerId: quote ? quote.customerId : all.customerId === undefined ? await customerFor(tx, requestId, all) : all.customerId };
    const values = { ...columns(input), ...(await correctiveColumns(tx, correctiveOf)), parentId: parentId ?? null, templateId: templateId ?? null, ...origin, title: own.title, number: await nextNumber(tx) };
    const row = await createRecord(
      tx,
      'workorder',
      workorders,
      values,
      (inner) => check(inner, { ...NO_DATES, locationId: null, assetId: null, customerId: null, parentId: parentId ?? null }, input),
      (inner, made) => saveRelated(inner, made, input),
    );
    await tellAssigned(tx, row);
    if (requestId) await approveRequest(tx, requestId, row);
    if (quoteId) await ordered(tx, quoteId, row);
    if (correctiveOf) await recordActivity(tx, { subjectType: 'workorder', subjectId: correctiveOf.workOrderId, verb: 'corrective_created', changes: { corrective: { from: null, to: row.number } } });
    return row;
  });
}

export const addWorkOrder = async (ctx: Ctx, input: z.output<typeof createWorkOrder>): Promise<WorkOrder> => afterSaving(ctx, (await insertWorkOrder(ctx, input)).id);

/** `version` null skips the check, for bulk changes where nobody has a form open. */
async function applyChange(ctx: Ctx, id: string, version: number | null, input: Input): Promise<void> {
  await inTx(ctx, async (tx) => {
    const { recurrence, dueDate, plannedDate } = await findRecord(tx, workorders, id, true);
    const assigned = await assignedPeople(tx, id);
    const after = await updateRecord(tx, 'workorder', workorders, id, version, columns(input), async (inner, before) => ({
      ...(await check(inner, before, input)),
      ...(await saveRelated(inner, before, input)),
    }));
    if (input.assigneeIds || input.teamIds) {
      await tellAssigned(tx, after, assigned);
      await stopTimersOfOthers(tx, id);
    }
    // Moving one date leaves the later ones where they were. A new pattern starts from the date it was chosen with.
    const planned = after.recurrence && isDeepStrictEqual(after.recurrence, recurrence) && after.dueDate !== (plannedDate ?? dueDate) ? (plannedDate ?? dueDate) : null;
    if (planned !== plannedDate) await tx.db.update(workorders).set({ plannedDate: planned }).where(eq(workorders.id, id));
  });
}

export async function changeWorkOrder(ctx: Ctx, id: string, { version, ...input }: z.output<typeof updateWorkOrder>): Promise<WorkOrder> {
  await applyChange(ctx, id, version, input);
  return afterSaving(ctx, id);
}

/** People who asked for this see its status on their request, or get an email. */
async function tellRequester(ctx: Ctx, workorderId: string, status: WorkOrderStatus) {
  const [request] = await ctx.db.select({ id: requests.id }).from(requests).where(eq(requests.workorderId, workorderId));
  if (!request) return;
  publish(ctx, { type: 'work_changed', subjectType: 'request', subjectId: request.id, audience: await requestAudience(ctx, request.id) });
  if (status === 'done') await emailAsker(ctx, request.id, 'done');
}

/** Does not touch the version: finishing work should not interrupt someone editing its details. */
export async function applyStatus(ctx: Ctx, id: string, status: WorkOrderStatus, withParent = false): Promise<void> {
  requirePermission(ctx, 'workorder.change_status');
  await inTx(ctx, async (tx) => {
    const before = await findRecord(tx, workorders, id, true);
    if (before.status === status) return;
    const done = status === 'done';
    const subs = done ? await subsOf(tx, id) : [];
    if (done) {
      await requireFilledIn(tx, before, subs);
      await stopTimers(tx, id);
    }
    await tx.db
      .update(workorders)
      .set({ status, completedAt: done ? tx.now() : null, completedBy: done ? tx.userId : null, updatedAt: tx.now() })
      .where(eq(workorders.id, id));
    await recordActivity(tx, { subjectType: 'workorder', subjectId: id, verb: 'status_changed', changes: { status: { from: before.status, to: status } } });
    // Finishing the main work order says enough.
    if (!withParent) await tellStatus(tx, before, status);
    await tellRequester(tx, id, status);
    if (!done) return;
    // Some of them may be hidden from this person, but the work is finished all the same.
    for (const sub of subs) await applyStatus({ ...tx, visibility: 'full' }, sub.id, 'done', true);
    await createNext(tx, before);
    await settlePlanWork(tx, before);
  });
}

export async function changeWorkOrderStatus(ctx: Ctx, id: string, status: WorkOrderStatus): Promise<WorkOrder> {
  await applyStatus(ctx, id, status);
  return afterSaving(ctx, id);
}

export const removeWorkOrder = (ctx: Ctx, id: string): Promise<void> =>
  deleteRecord(ctx, 'workorder', workorders, id, async (tx) => {
    const subs = await subsOf(tx, id);
    for (const sub of subs) requireOwnOrAny(tx, 'workorder', 'delete', sub.createdBy);
    for (const sub of subs) await removeWorkOrder({ ...tx, visibility: 'full' }, sub.id);
    await stopTimers(tx, id);
    await putAllBack(tx, id);
  });

/** Each one is saved or refused on its own. */
export async function bulkChange(ctx: Ctx, input: z.output<typeof bulkWorkOrders>): Promise<{ results: BulkResult[] }> {
  const results: BulkResult[] = [];
  for (const id of input.ids) {
    try {
      await inTx(ctx, async (tx) => {
        if ('delete' in input) return removeWorkOrder(tx, id);
        const { status, ...fields } = input.change;
        // Status first: handing the work to someone else can hide it from the person doing this.
        if (status) await applyStatus(tx, id, status);
        if (Object.keys(fields).length) await applyChange(tx, id, null, fields);
      });
      results.push({ id, ok: true });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ id, ok: false, message: err.message });
    }
  }
  return { results };
}
