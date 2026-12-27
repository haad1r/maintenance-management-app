import { addDays, formatISO, parseISO } from 'date-fns';
import { and, eq, inArray, not, sql, type SQL } from 'drizzle-orm';
import { ASSET_STATUSES } from '../../../shared/contracts/asset';
import { calendarDate, PRIORITIES, WORK_TYPES, WORKORDER_STATUSES } from '../../../shared/contracts/workorder';
import type { Filter } from '../../../shared/filters';
import type { Ctx } from '../../core/context';
import { RECURRENCE_KINDS } from '../../../shared/recurrence';
import { linkedToFilter } from '../../core/links';
import { arrayFilter, badFilter, linkFilter, textFilter, uuidFilter, yesOrNo, type FilterBuilder, type ListSpec } from '../../core/listing';
import { withinFilter } from '../../core/tree';
import { assignedTo } from '../../core/visibility';
import { assets } from '../../db/schema/assets';
import { recordLinks } from '../../db/schema/links';
import { locations } from '../../db/schema/locations';
import { procedureVersions } from '../../db/schema/procedures';
import { requests } from '../../db/schema/requests';
import { workorders } from '../../db/schema/workorders';
import { hasPlanned, lacksPlanned, usesPart } from '../parts/planned';
import { isShared } from '../shares/active';
import { wallClock } from './dates';

/** `today`, `today+7` or `today-30` keep a saved filter current; anything else must be a calendar date. */
function resolveDate(value: string, ctx: Ctx): string {
  const relative = /^today(?:([+-])(\d{1,4}))?$/.exec(value);
  if (!relative) {
    if (!calendarDate.safeParse(value).success) throw badFilter();
    return value;
  }
  const days = Number(`${relative[1] ?? '+'}${relative[2] ?? 0}`);
  return formatISO(addDays(parseISO(wallClock(ctx.now(), ctx.timeZone).date), days), { representation: 'date' });
}

const dateFilter = (column: typeof workorders.dueDate | typeof workorders.startDate): FilterBuilder => (f, ctx) => {
  if (f.op === 'is_empty') return sql`${column} is null`;
  if (f.op === 'is_not_empty') return sql`${column} is not null`;
  if (f.op !== 'between' || !f.values?.some(Boolean)) throw badFilter();
  const [from, to] = f.values.map((d) => d && resolveDate(d, ctx));
  return and(sql`${column} is not null`, from ? sql`${column} >= ${from}::date` : undefined, to ? sql`${column} <= ${to}::date` : undefined)!;
};

/** Work without an asset counts as empty, and as "not" whatever was chosen. */
const onAsset = (condition: FilterBuilder): FilterBuilder => (f, ctx) => {
  const has = (g: Filter) => sql`exists (select 1 from ${assets} where ${assets.id} = ${workorders.assetId} and ${condition(g, ctx)})`;
  if (f.op === 'not_in') return not(has({ ...f, op: 'in' }));
  if (f.op === 'is_empty') return not(has({ ...f, op: 'is_not_empty' }));
  return has(f);
};

/** Not done by when it was due. */
export const isLate = (ctx: Ctx): SQL => {
  const { date, time } = wallClock(ctx.now(), ctx.timeZone);
  return sql`(${workorders.status} <> 'done' and ${workorders.dueDate} is not null and
    (${workorders.dueDate} < ${date}::date or (${workorders.dueDate} = ${date}::date and coalesce(${workorders.dueTime} <= ${time}, false))))`;
};
const overdue = yesOrNo(isLate);

const fromRequest = yesOrNo(() => sql`exists (select 1 from ${requests} where ${requests.workorderId} = ${workorders.id})`);

const recurrence: FilterBuilder = (f) => {
  const values = f.values ?? [];
  if (!values.length || values.some((v) => v !== 'none' && !(RECURRENCE_KINDS as readonly string[]).includes(v))) throw badFilter();
  const chosen = inArray(sql`coalesce(${workorders.recurrence}->>'kind', 'none')`, values);
  if (f.op === 'in') return chosen;
  if (f.op === 'not_in') return not(chosen);
  throw badFilter();
};

const level: FilterBuilder = (f) => {
  const [value] = f.values ?? [];
  if (f.op !== 'in' || f.values?.length !== 1 || (value !== 'parent' && value !== 'sub')) throw badFilter();
  if (value === 'sub') return sql`${workorders.parentId} is not null`;
  return sql`exists (select 1 from ${workorders} as sub where sub.parent_id = ${workorders.id} and sub.deleted_at is null)`;
};

const position = (column: typeof workorders.priority | typeof workorders.status, order: readonly string[]): SQL =>
  sql`array_position(array[${sql.join(order.map((v) => sql`${v}`), sql`, `)}]::text[], ${column})`;

const due = sql`(${workorders.dueDate}::text || ' ' || coalesce(${workorders.dueTime}, '24:00'))`;

const partAvailability: FilterBuilder = (f) => {
  const is = { none: () => sql`not ${hasPlanned()}`, missing: lacksPlanned, available: () => sql`(${hasPlanned()} and not ${lacksPlanned()})` };
  const chosen = (f.values ?? []).map((v) => (Object.hasOwn(is, v) ? is[v as keyof typeof is]() : null));
  if (!chosen.length || chosen.includes(null) || (f.op !== 'in' && f.op !== 'not_in')) throw badFilter();
  const any = sql`(${sql.join(chosen as SQL[], sql` or `)})`;
  return f.op === 'in' ? any : sql`not ${any}`;
};

export const spec: ListSpec<typeof workorders> = {
  table: workorders,
  searchable: [workorders.title, workorders.description, sql`('#' || ${workorders.number})`],
  filters: {
    assignedTo: linkFilter((ids) => sql`exists (select 1 from ${recordLinks} where ${recordLinks.fromId} = ${workorders.id}
      and ${recordLinks.toType} in ('person', 'team') ${ids ? sql`and ${inArray(recordLinks.toId, ids)}` : sql``})`),
    dueDate: dateFilter(workorders.dueDate),
    startDate: dateFilter(workorders.startDate),
    overdue,
    recurrence,
    level,
    fromRequest,
    shared: yesOrNo(isShared),
    location: withinFilter(workorders.locationId, locations),
    part: linkFilter(usesPart),
    partAvailability,
    priority: textFilter(workorders.priority, PRIORITIES),
    asset: uuidFilter(workorders.assetId),
    assetStatus: onAsset(textFilter(assets.status, ASSET_STATUSES)),
    assetTypes: onAsset(arrayFilter(assets.types)),
    completedBy: uuidFilter(workorders.completedBy),
    creator: uuidFilter(workorders.createdBy),
    status: textFilter(workorders.status, WORKORDER_STATUSES),
    category: linkedToFilter(workorders.id, 'category'),
    template: uuidFilter(workorders.templateId),
    plan: uuidFilter(workorders.planId),
    vendor: linkedToFilter(workorders.id, 'vendor'),
    customer: uuidFilter(workorders.customerId),
    procedure: linkFilter((ids) => sql`exists (select 1 from ${procedureVersions} where ${procedureVersions.id} = ${workorders.procedureVersionId} ${ids ? sql`and ${inArray(procedureVersions.procedureId, ids)}` : sql``})`),
    workType: textFilter(workorders.workType, WORK_TYPES),
  },
  sorts: {
    priority: position(workorders.priority, PRIORITIES),
    dueDate: due,
    createdAt: workorders.createdAt,
    updatedAt: workorders.updatedAt,
    completedAt: workorders.completedAt,
    number: workorders.number,
    title: workorders.title,
    status: position(workorders.status, WORKORDER_STATUSES),
  },
  defaultSort: 'createdAt:desc',
  tieBreak: [sql`${due} asc nulls last`, sql`${workorders.number} desc`],
};

/** The To Do groups, in order. Each work order belongs to the first one that fits. */
export function todoGroups(ctx: Ctx) {
  const open = sql`${workorders.status} <> 'done'`;
  const assigned = assignedTo(ctx.userId);
  const created = eq(workorders.createdBy, ctx.userId);
  return {
    assigned_to_me: and(open, assigned)!,
    created_by_me: and(open, not(assigned), created)!,
    all_open: and(open, not(assigned), sql`${workorders.createdBy} is distinct from ${ctx.userId}`)!,
  };
}

/** On its due date, or its start date when it has no due date. */
export const onCalendar = (from: string, to: string): SQL =>
  sql`coalesce(${workorders.dueDate}, ${workorders.startDate}) between ${from}::date and ${to}::date`;
