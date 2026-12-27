import { and, asc, eq, inArray, lt } from 'drizzle-orm';
import type { z } from 'zod';
import type { AssetHealth, healthQuery } from '../../../shared/contracts/report';
import type { Filter } from '../../../shared/filters';
import { availabilityOf, healthOf, mtbfOf, mttrOf, type Span, spansOf, type StatusChange } from '../../../shared/health';
import { addDays } from '../../../shared/recurrence';
import { pointsOf, resolveRange, stepOf } from '../../../shared/reports';
import type { Ctx } from '../../core/context';
import { recordRefs } from '../../core/crud';
import { badFilter, buildWhere } from '../../core/listing';
import { can, requirePermission } from '../../core/permissions';
import { assets, assetStatusEvents } from '../../db/schema/assets';
import { locations } from '../../db/schema/locations';
import { spec } from '../assets/service';
import { dueInstant, wallClock } from '../workorders/dates';
import { runReport } from './query';

/** These two choose downtimes rather than assets: what does not fit is left out of the time that counts. */
const DOWNTIME = { downtimeType: (s: Span) => s.kind, downtimeReason: (s: Span) => s.reason };
const isDowntime = (f: Filter) => Object.hasOwn(DOWNTIME, f.field);

function fits(span: Span, filters: Filter[]): boolean {
  if (span.kind === 'online' || span.kind === 'untracked') return true;
  return filters.every((f) => {
    const value = DOWNTIME[f.field as keyof typeof DOWNTIME](span);
    if (f.op === 'is_empty') return !value;
    if (f.op === 'is_not_empty') return !!value;
    if (!f.values?.length || (f.op !== 'in' && f.op !== 'not_in')) throw badFilter();
    return f.values.includes(value ?? '') === (f.op === 'in');
  });
}

/** How well assets kept running, from the history of their status. */
export async function assetHealth(ctx: Ctx, ask: z.output<typeof healthQuery>): Promise<AssetHealth> {
  requirePermission(ctx, 'asset.view');
  const now = ctx.now().getTime();
  const today = wallClock(ctx.now(), ctx.timeZone).date;
  const dates = resolveRange(ask.range, today);
  const step = stepOf(dates);
  const startOf = (date: string) => dueInstant(date, '00:00', ctx.timeZone).getTime();
  // What has not happened yet is neither up nor down.
  const from = startOf(dates.from);
  const to = Math.min(startOf(addDays(dates.to, 1)), now);

  const chosen = ask.filter.filter(isDowntime);
  const rows = await ctx.db.select().from(assets).where(buildWhere(ctx, spec, { q: '', filter: ask.filter.filter((f) => !isDowntime(f)) })).orderBy(asc(assets.name));
  const ids = rows.map((r) => r.id);
  const events = ids.length ? await ctx.db.select().from(assetStatusEvents).where(and(eq(assetStatusEvents.organizationId, ctx.orgId), inArray(assetStatusEvents.assetId, ids), lt(assetStatusEvents.at, new Date(now + 1)))).orderBy(asc(assetStatusEvents.at), asc(assetStatusEvents.id)) : [];
  const changes = Map.groupBy(events, (e) => e.assetId);
  const between = (r: (typeof rows)[number], a: number, b: number) =>
    spansOf(r.createdAt.getTime(), (changes.get(r.id) ?? []).map((e): StatusChange => ({ at: e.at.getTime(), status: e.status, downtimeType: e.downtimeType, reason: e.reason })), a, b).filter((s) => fits(s, chosen));
  const spans = new Map(rows.map((r) => [r.id, between(r, from, to)]));
  const all = [...spans.values()].flat();
  const whole = healthOf(all);

  // The work behind it, as far as this person may see it.
  const costs = can(ctx, 'workorder.view') && can(ctx, 'cost.view') ? await runReport(ctx, { measures: ['labour_cost', 'parts_cost'], by: 'asset', range: dates, filter: [] }) : null;
  const costOf = new Map(costs?.rows!.map((r) => [r.id, r.values]));
  const places = await recordRefs(ctx, locations, rows.map((r) => r.locationId));
  const count = (test: (r: (typeof rows)[number]) => boolean) => rows.filter(test).length;
  const starts = pointsOf(dates, step);
  const reasons = Map.groupBy(all.filter((s) => s.kind === 'unplanned'), (s) => s.reason);
  return {
    ...dates,
    step,
    at: ctx.now().toISOString(),
    now: {
      online: count((r) => r.status === 'online'),
      unplanned: count((r) => r.status === 'offline' && r.downtimeType !== 'planned'),
      planned: count((r) => r.status === 'offline' && r.downtimeType === 'planned'),
      untracked: count((r) => r.status === 'do_not_track'),
    },
    last30Days: availabilityOf(healthOf(rows.flatMap((r) => between(r, startOf(addDays(today, -30)), now)))),
    totals: { availability: availabilityOf(whole), planned: whole.planned, unplanned: whole.unplanned, failures: whole.failures, mtbf: mtbfOf(whole), mttr: mttrOf(whole) },
    points: starts.map((start, i) => {
      const part = healthOf(all, { from: startOf(start), to: i + 1 < starts.length ? startOf(starts[i + 1]!) : to });
      return { start, availability: availabilityOf(part), planned: part.planned, unplanned: part.unplanned };
    }),
    assets: rows.map((r) => {
      const h = healthOf(spans.get(r.id)!);
      const cost = costOf.get(r.id);
      return {
        id: r.id,
        name: r.name,
        status: { status: r.status, downtimeType: r.downtimeType, reason: r.downtimeReason },
        criticality: r.criticality,
        location: places.get(r.locationId ?? '') ?? null,
        types: r.types,
        availability: availabilityOf(h),
        planned: h.planned,
        unplanned: h.unplanned,
        failures: h.failures,
        labourCents: costs && (cost?.labour_cost ?? 0),
        partsCents: costs && (cost?.parts_cost ?? 0),
      };
    }).sort((x, y) => y.unplanned - x.unplanned || y.failures - x.failures || x.name.localeCompare(y.name)),
    reasons: [...reasons].map(([reason, list]) => ({ reason, hours: healthOf(list).unplanned, failures: healthOf(list).failures })).sort((x, y) => y.hours - x.hours),
  };
}
