import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { Figures, ReportData, reportQuery, ReportRow } from '../../../shared/contracts/report';
import { type Measure, measure, pointsOf, resolveRange, type Source, type Split, splitsFor, stepOf } from '../../../shared/reports';
import type { Ctx } from '../../core/context';
import { recordRefs } from '../../core/crud';
import { AppError } from '../../core/errors';
import { personRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import { assets } from '../../db/schema/assets';
import { categories } from '../../db/schema/categories';
import { locations } from '../../db/schema/locations';
import { teamMembers, teams } from '../../db/schema/teams';
import { vendors } from '../../db/schema/vendors';
import { wallClock } from '../workorders/dates';
import { figure, fitsRequests, rowsOf, splitOf, type Rows } from './sources';

export type ReportAsk = Omit<z.output<typeof reportQuery>, 'measures'> & { measures: Measure[] };

type Found = { key: string | null; values: Figures }[];

/** One query for everything that comes from the same rows. */
async function read(ctx: Ctx, rows: Rows, measures: Measure[], between: SQL, split?: { key: SQL; joins: Rows['joins'] }): Promise<Found> {
  const columns = Object.fromEntries(measures.map((m) => [m, figure(ctx, m)]));
  let query = ctx.db.select({ key: split?.key ?? sql`null`, ...columns }).from(rows.from as never).$dynamic();
  for (const j of [...rows.joins, ...(split?.joins ?? [])]) query = j.left ? query.leftJoin(j.table, j.on) : (query.innerJoin(j.table, j.on) as unknown as typeof query);
  const found = (await (split ? query.where(and(rows.where, between)).groupBy(sql`1`) : query.where(and(rows.where, between)))) as ({ key: string | null } & Record<string, unknown>)[];
  return found.map(({ key, ...values }) => ({ key, values: Object.fromEntries(measures.map((m) => [m, values[m] === null ? null : Number(values[m])])) }));
}

const TABLES = { asset: assets, location: locations, category: categories, vendor: vendors, team: teams };

async function nameRows(ctx: Ctx, by: Exclude<Split, 'time'>, found: Map<string | null, Figures>): Promise<ReportRow[]> {
  const ids = [...found.keys()].filter((id) => id !== null);
  if (by === 'asset_type') return [...found].map(([id, values]) => ({ id, name: id ?? 'None', values }));
  const people = by === 'user' ? await personRefs(ctx, ids) : null;
  const refs = by === 'user' ? null : await recordRefs(ctx, TABLES[by], ids);
  const members = new Map<string, number>();
  if (by === 'team' && ids.length) {
    const counts = await ctx.db.select({ id: teamMembers.teamId, n: sql<number>`count(*)::int` }).from(teamMembers).where(and(eq(teamMembers.organizationId, ctx.orgId), inArray(teamMembers.teamId, ids))).groupBy(teamMembers.teamId);
    for (const c of counts) members.set(c.id, c.n);
  }
  return [...found].map(([id, values]) => ({
    id,
    name: id === null ? 'None' : (people?.get(id)?.name ?? refs?.get(id)?.name ?? ''),
    ...(id !== null && refs?.get(id)?.deleted ? { deleted: true } : {}),
    ...(by === 'team' && id !== null ? { members: members.get(id) ?? 0 } : {}),
    values,
  }));
}

/** Works out any report: which figures, split how, over which days, for which work. */
export async function runReport(ctx: Ctx, ask: ReportAsk): Promise<ReportData> {
  const { by, filter } = ask;
  for (const m of ask.measures) requirePermission(ctx, measure(m).source === 'requests' ? 'request.view' : 'workorder.view');
  const measures = ask.measures.filter((m) => measure(m).unit !== 'money' || can(ctx, 'cost.view'));
  if (!measures.length) throw new AppError('forbidden', 'You do not have permission to see costs.');
  if (!splitsFor(measures).includes(by)) throw invalid('by', 'These figures cannot be grouped that way.');

  const dates = resolveRange(ask.range, wallClock(ctx.now(), ctx.timeZone).date);
  const step = stepOf(dates);
  const bySource = Map.groupBy(measures, (m) => measure(m).source);
  // A split only has rows where something was counted; the rest is zero, or nothing for an average.
  const empty = (): Figures => Object.fromEntries(measures.map((m) => [m, m === 'hours_to_complete' || m === 'mttr' ? null : 0]));
  const totals = empty();
  const parts = new Map<string | null, Figures>(by === 'time' ? pointsOf(dates, step).map((start) => [start, empty()]) : []);
  for (const [source, wanted] of bySource) {
    const rows = rowsOf(ctx, source as Source, filter);
    const between = sql`${rows.day} between ${dates.from}::date and ${dates.to}::date`;
    Object.assign(totals, (await read(ctx, rows, wanted, between))[0]!.values);
    const split = by === 'time' ? { key: sql`date_trunc(${sql.raw(`'${step}'`)}, ${rows.day})::date::text`, joins: [] } : splitOf(source as Source, by);
    for (const { key, values } of await read(ctx, rows, wanted, between, split)) {
      if (!parts.has(key)) parts.set(key, empty());
      Object.assign(parts.get(key)!, values);
    }
  }
  const first = measures[0]!;
  // Such as someone who added parts but no time, when only time is asked for.
  if (by !== 'time') for (const [key, values] of parts) if (!Object.values(values).some(Boolean)) parts.delete(key);
  return {
    ...dates,
    step,
    totals,
    points: by === 'time' ? [...parts].map(([start, values]) => ({ start: start!, values })) : null,
    rows: by === 'time' ? null : (await nameRows(ctx, by, parts)).sort((x, y) => (y.values[first] ?? -1) - (x.values[first] ?? -1) || x.name.localeCompare(y.name)),
    ignored: bySource.has('requests') ? filter.filter((f) => !fitsRequests(f)).map((f) => f.field) : [],
  };
}
