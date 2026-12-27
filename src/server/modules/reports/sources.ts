import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Filter } from '../../../shared/filters';
import type { Measure, Source, Split } from '../../../shared/reports';
import type { Ctx } from '../../core/context';
import { buildWhere } from '../../core/listing';
import { procedureAnswers } from '../../db/schema/answers';
import { assets } from '../../db/schema/assets';
import { otherCosts, partUses, timeEntries } from '../../db/schema/costs';
import { recordLinks } from '../../db/schema/links';
import { procedureVersions } from '../../db/schema/procedures';
import { requests } from '../../db/schema/requests';
import { workorders } from '../../db/schema/workorders';
import { spec as requestSpec } from '../requests/service';
import { spec as orderSpec } from '../workorders/query';

export const dayHere = (ctx: Ctx, moment: SQL | typeof workorders.createdAt): SQL => sql`(${moment} at time zone ${ctx.timeZone})::date`;

/** The moment a work order stops being on time, as `dueInstant` has it. */
const dueMoment = (ctx: Ctx) => sql`((${workorders.dueDate} + coalesce(${workorders.dueTime}, '00:00')::time
  + case when ${workorders.dueTime} is null then interval '1 day' else interval '0' end) at time zone ${ctx.timeZone})`;

/** Time, parts and other costs of every work order, one row for each, rounded as `labourOf` and `costOf` do. */
export const spent = (ctx: Ctx) => sql`(
  select ${timeEntries.workorderId} as workorder_id, ${timeEntries.workedOn} as day, ${timeEntries.userId} as person, ${timeEntries.minutes} as minutes,
    round(${timeEntries.minutes} * coalesce(${timeEntries.rateCents}, 0) / 60.0) as labour, 0 as parts, 0 as other
  from ${timeEntries} where ${timeEntries.organizationId} = ${ctx.orgId} and ${timeEntries.deletedAt} is null and ${timeEntries.minutes} is not null
  union all
  select ${partUses.workorderId}, ${dayHere(ctx, sql`${partUses.createdAt}`)}, ${partUses.createdBy}, 0, 0, round(${partUses.quantity} * coalesce(${partUses.unitCostCents}, 0)), 0
  from ${partUses} where ${partUses.organizationId} = ${ctx.orgId} and ${partUses.deletedAt} is null
  union all
  select ${otherCosts.workorderId}, ${dayHere(ctx, sql`${otherCosts.createdAt}`)}, ${otherCosts.createdBy}, 0, 0, 0, ${otherCosts.amountCents}
  from ${otherCosts} where ${otherCosts.organizationId} = ${ctx.orgId} and ${otherCosts.deletedAt} is null
) as spent`;

const repeats = sql`(${workorders.recurrence} is not null or ${workorders.planId} is not null)`;
const when = (condition: SQL) => sql`count(*) filter (where ${condition})::int`;
const all = sql`count(*)::int`;
const hours = sql`extract(epoch from ${workorders.completedAt} - ${workorders.createdAt}) / 3600`;
const money = (what: SQL) => sql`coalesce(sum(${what}), 0)::float8`;
const isDone = eq(workorders.status, 'done');

/** How each figure is worked out from the rows of its source. */
export function figure(ctx: Ctx, m: Measure): SQL {
  const due = dueMoment(ctx);
  switch (m) {
    case 'created':
    case 'completed':
    case 'requested': return all;
    case 'preventive':
    case 'reactive':
    case 'other': return when(eq(workorders.workType, m));
    case 'repeating': return when(repeats);
    case 'not_repeating': return when(sql`not ${repeats}`);
    case 'status_open': return when(eq(workorders.status, 'open'));
    case 'status_on_hold': return when(eq(workorders.status, 'on_hold'));
    case 'status_in_progress': return when(eq(workorders.status, 'in_progress'));
    case 'status_done': return when(isDone);
    case 'priority_none': return when(eq(workorders.priority, 'none'));
    case 'priority_low': return when(eq(workorders.priority, 'low'));
    case 'priority_medium': return when(eq(workorders.priority, 'medium'));
    case 'priority_high': return when(eq(workorders.priority, 'high'));
    case 'on_time': return when(sql`${isDone} and ${workorders.completedAt} < ${due}`);
    case 'late': return when(sql`${isDone} and ${workorders.completedAt} >= ${due}`);
    case 'overdue': return when(sql`not ${isDone} and ${ctx.now().toISOString()}::timestamptz >= ${due}`);
    case 'hours_to_complete': return sql`avg(${hours})::float8`;
    case 'mttr': return sql`(avg(${hours}) filter (where ${eq(workorders.workType, 'reactive')}))::float8`;
    case 'hours_logged': return sql`coalesce(sum(spent.minutes)::float8 / 60, 0)`;
    case 'labour_cost': return money(sql`spent.labour`);
    case 'parts_cost': return money(sql`spent.parts`);
    case 'other_cost': return money(sql`spent.other`);
    case 'total_cost': return money(sql`spent.labour + spent.parts + spent.other`);
    case 'passed': return when(sql`${procedureAnswers.value} = '"pass"'::jsonb`);
    case 'flagged': return when(sql`${procedureAnswers.value} = '"flag"'::jsonb`);
    case 'failed': return when(sql`${procedureAnswers.value} = '"fail"'::jsonb`);
    case 'req_pending': return when(eq(requests.status, 'pending'));
    case 'req_approved': return when(eq(requests.status, 'approved'));
    case 'req_declined': return when(eq(requests.status, 'declined'));
  }
}

export interface Rows {
  from: typeof workorders | typeof requests;
  joins: { left: boolean; table: SQL; on: SQL }[];
  day: SQL;
  where: SQL;
}

const REQUEST_FILTERS = ['priority', 'location', 'asset', 'creator'];
export const fitsRequests = (f: Filter) => REQUEST_FILTERS.includes(f.field);

/** The rows a group of measures is worked out from. Only what this person may see is among them. */
export function rowsOf(ctx: Ctx, source: Source, filter: Filter[]): Rows {
  if (source === 'requests') return { from: requests, joins: [], day: dayHere(ctx, sql`${requests.createdAt}`), where: buildWhere(ctx, requestSpec, { q: '', filter: filter.filter(fitsRequests) }) };
  const orders = { from: workorders, joins: [], where: buildWhere(ctx, orderSpec, { q: '', filter }) };
  switch (source) {
    case 'created': return { ...orders, day: dayHere(ctx, workorders.createdAt) };
    case 'completed': return { ...orders, day: dayHere(ctx, sql`${workorders.completedAt}`) };
    case 'due': return { ...orders, day: sql`${workorders.dueDate}` };
    case 'spent': return { ...orders, joins: [{ left: false, table: spent(ctx), on: sql`spent.workorder_id = ${workorders.id}` }], day: sql`spent.day` };
    case 'answers': return {
      ...orders,
      joins: [
        { left: false, table: sql`${procedureAnswers}`, on: sql`${procedureAnswers.workorderId} = ${workorders.id} and ${procedureAnswers.versionId} = ${workorders.procedureVersionId}` },
        { left: false, table: sql`${procedureVersions}`, on: sql`${procedureVersions.id} = ${procedureAnswers.versionId}` },
      ],
      where: and(orders.where, sql`exists (select 1 from jsonb_array_elements(${procedureVersions.items}) as item where item->>'id' = ${procedureAnswers.fieldId} and item->>'type' = 'inspection')`)!,
      day: dayHere(ctx, sql`${procedureAnswers.answeredAt}`),
    };
  }
}

const LINKS = { team: 'team', user: 'person', category: 'category', vendor: 'vendor' } as const;

/** What a row belongs to. Work with several teams gives a row for each of them. */
export function splitOf(source: Source, by: Exclude<Split, 'time'>): { key: SQL; joins: Rows['joins'] } {
  const table = source === 'requests' ? requests : workorders;
  if (by === 'asset') return { key: sql`${table.assetId}::text`, joins: [] };
  if (by === 'location') return { key: sql`${table.locationId}::text`, joins: [] };
  if (by === 'asset_type') {
    return {
      key: sql`kind.name`,
      joins: [
        { left: true, table: sql`${assets}`, on: sql`${assets.id} = ${table.assetId}` },
        { left: true, table: sql`lateral unnest(${assets.types}) as kind(name)`, on: sql`true` },
      ],
    };
  }
  // Time belongs to whoever worked it, not to everyone the work was given to.
  if (by === 'user' && source === 'spent') return { key: sql`spent.person::text`, joins: [] };
  return { key: sql`${recordLinks.toId}::text`, joins: [{ left: true, table: sql`${recordLinks}`, on: sql`${recordLinks.fromId} = ${workorders.id} and ${recordLinks.toType} = ${LINKS[by]}` }] };
}
