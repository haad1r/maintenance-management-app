import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { TimeType } from '../../../shared/contracts/cost';
import { costOf, labourOf } from '../../../shared/money';
import { type Answers, fieldsOf, isAnswered, scoreOf, shownItems } from '../../../shared/procedure';
import { describe } from '../../../shared/recurrence';
import { scoped, type Ctx } from '../../core/context';
import { recordRefs } from '../../core/crud';
import { filterWhere } from '../../core/listing';
import { personRefs } from '../../core/people';
import { procedureAnswers } from '../../db/schema/answers';
import { assets } from '../../db/schema/assets';
import { otherCosts, partUses, timeEntries } from '../../db/schema/costs';
import { locations } from '../../db/schema/locations';
import { parts } from '../../db/schema/parts';
import { requests } from '../../db/schema/requests';
import { teamMembers, teams } from '../../db/schema/teams';
import { vendors } from '../../db/schema/vendors';
import { workorders } from '../../db/schema/workorders';
import { dayHere, spent } from '../reports/sources';
import { listRequests } from '../requests/service';
import { versionsById } from '../workorders/procedure';
import { spec as orderSpec } from '../workorders/query';
import { listWorkOrders } from '../workorders/service';
import { answerText } from './answers';
import { type Ask, dayAndTime, during, type Found, hours, type Line, listAsk, money, names, onDays, said, spoken, stamp } from './write';

/** What was filled in on each of these, by work order. */
async function filledIn(ctx: Ctx, ids: string[]): Promise<Map<string, Line>> {
  const used = await ctx.db.select({ id: workorders.id, versionId: workorders.procedureVersionId }).from(workorders).where(and(scoped(ctx, workorders), inArray(workorders.id, ids), isNotNull(workorders.procedureVersionId)));
  if (!used.length) return new Map();
  const versions = await versionsById(ctx, used.map((u) => u.versionId));
  const given = await ctx.db.select().from(procedureAnswers).where(and(eq(procedureAnswers.organizationId, ctx.orgId), inArray(procedureAnswers.workorderId, used.map((u) => u.id))));
  const byOrder = Map.groupBy(given, (g) => g.workorderId);
  return new Map(used.map(({ id, versionId }) => {
    const { version, name } = versions.get(versionId!)!;
    const answers: Answers = Object.fromEntries((byOrder.get(id) ?? []).filter((g) => g.versionId === versionId).map((g) => [g.fieldId, g.value]));
    const fields = fieldsOf(shownItems(version.items, answers));
    const answered = fields.filter((f) => isAnswered(answers[f.id]));
    return [id, {
      procedure: name,
      answered: `${answered.length} of ${fields.length}`,
      score: version.scoring ? (scoreOf(version.items, answers)?.percent ?? null) : null,
      answers: answered.map((f) => `${f.label}: ${answerText(f, answers[f.id]!)}`).join('\n'),
    }];
  }));
}

export async function exportWorkOrders(ctx: Ctx, ask: Ask): Promise<Found> {
  const { include, procedure } = ask.settings;
  const where = or(
    ...(include.includes('created') ? [during(ctx, workorders.createdAt, ask), onDays(workorders.startDate, ask)] : []),
    ...(include.includes('due') ? [onDays(workorders.dueDate, ask)] : []),
    ...(include.includes('completed') ? [during(ctx, workorders.completedAt, ask)] : []),
  );
  const { items, total } = await listWorkOrders(ctx, listAsk(ask, 'number:asc'), where);
  if (!items.length) return { rows: [], total };
  const ids = items.map((w) => w.id);
  const sums = await ctx.db
    .select({ id: sql<string>`spent.workorder_id`, minutes: sql<number>`sum(spent.minutes)::float8`, labour: sql<number>`sum(spent.labour)::float8`, parts: sql<number>`sum(spent.parts)::float8`, other: sql<number>`sum(spent.other)::float8` })
    .from(spent(ctx))
    .where(inArray(sql`spent.workorder_id`, ids))
    .groupBy(sql`spent.workorder_id`);
  const spentOn = new Map(sums.map((s) => [s.id, s]));
  const filled = procedure === 'none' ? null : await filledIn(ctx, ids);
  return {
    total,
    rows: items.map((w) => {
      const s = spentOn.get(w.id) ?? { minutes: 0, labour: 0, parts: 0, other: 0 };
      return {
        number: w.number,
        title: w.title,
        status: spoken(w.status),
        priority: spoken(w.priority),
        workType: spoken(w.workType),
        description: said(w.description),
        assignees: names(w.assignees),
        teams: names(w.teams),
        location: w.location?.name ?? null,
        asset: w.asset?.name ?? null,
        categories: names(w.categories),
        vendors: names(w.vendors),
        customer: w.customer?.name ?? null,
        parts: w.parts.map((p) => `${p.quantity} × ${p.part.name}`).join(', '),
        start: dayAndTime(w.startDate, w.startTime),
        due: dayAndTime(w.dueDate, w.dueTime),
        recurrence: w.recurrence && describe(w.recurrence),
        estimate: hours(w.estimatedMinutes),
        parent: w.parent && `#${w.parent.number}`,
        request: w.request && `#${w.request.number}`,
        createdBy: w.createdBy?.name ?? null,
        createdAt: stamp(ctx, w.createdAt),
        completedBy: w.completedBy?.name ?? null,
        completedAt: stamp(ctx, w.completedAt),
        hours: hours(s.minutes),
        labour: money(s.labour),
        used: money(s.parts),
        other: money(s.other),
        total: money(s.labour + s.parts + s.other),
        ...filled?.get(w.id),
      };
    }),
  };
}

export async function exportRequests(ctx: Ctx, ask: Ask): Promise<Found> {
  const { items, total } = await listRequests(ctx, listAsk(ask, 'number:asc'), during(ctx, requests.createdAt, ask));
  return {
    total,
    rows: items.map((r) => ({
      number: r.number,
      title: r.title,
      status: spoken(r.status),
      priority: spoken(r.priority),
      description: said(r.description),
      location: r.location?.name ?? null,
      asset: r.asset?.name ?? null,
      createdBy: r.createdBy?.name ?? r.automation?.name ?? null,
      contact: said(r.contact),
      portal: r.portal?.name ?? null,
      createdAt: stamp(ctx, r.createdAt),
      decidedBy: r.decidedBy?.name ?? null,
      decidedAt: stamp(ctx, r.decidedAt),
      reason: r.declineReason,
      order: r.workOrder && `#${r.workOrder.number}`,
      orderStatus: r.workOrder && (r.workOrder.deleted ? 'Deleted' : spoken(r.workOrder.status)),
    })),
  };
}

/** One row for each time entry, used part and other cost. */
export async function exportTimeAndCosts(ctx: Ctx, ask: Ask): Promise<Found> {
  const wo = workorders;
  const mine = and(scoped(ctx, wo), ...filterWhere(ctx, orderSpec.filters, ask.settings.filter));
  const day = (column: typeof partUses.createdAt | typeof otherCosts.createdAt) => sql<string>`${dayHere(ctx, sql`${column}`)}::text`;
  const time = await ctx.db.select({ e: timeEntries, wo }).from(timeEntries).innerJoin(wo, eq(wo.id, timeEntries.workorderId)).where(and(mine, isNull(timeEntries.deletedAt), isNotNull(timeEntries.minutes), onDays(timeEntries.workedOn, ask))).orderBy(asc(timeEntries.seq));
  const used = await ctx.db.select({ e: partUses, wo, day: day(partUses.createdAt) }).from(partUses).innerJoin(wo, eq(wo.id, partUses.workorderId)).where(and(mine, isNull(partUses.deletedAt), during(ctx, partUses.createdAt, ask))).orderBy(asc(partUses.seq));
  const other = await ctx.db.select({ e: otherCosts, wo, day: day(otherCosts.createdAt) }).from(otherCosts).innerJoin(wo, eq(wo.id, otherCosts.workorderId)).where(and(mine, isNull(otherCosts.deletedAt), during(ctx, otherCosts.createdAt, ask))).orderBy(asc(otherCosts.seq));

  const orders = [...time, ...used, ...other].map((r) => r.wo);
  const people = await personRefs(ctx, [...time.map((r) => r.e.userId), ...used.map((r) => r.e.createdBy), ...other.map((r) => r.e.createdBy)]);
  const things = await recordRefs(ctx, assets, orders.map((w) => w.assetId));
  const places = await recordRefs(ctx, locations, orders.map((w) => w.locationId));
  const items = await recordRefs(ctx, parts, used.map((r) => r.e.partId));
  const shops = await recordRefs(ctx, vendors, other.map((r) => r.e.vendorId));
  const line = (w: typeof wo.$inferSelect, on: string, person: string | null, more: Line) => ({
    on,
    cells: { day: on, number: w.number, title: w.title, location: places.get(w.locationId ?? '')?.name ?? null, asset: things.get(w.assetId ?? '')?.name ?? null, person: people.get(person ?? '')?.name ?? null, ...more },
    number: w.number,
  });
  const lines = [
    ...time.map(({ e, wo: w }) => line(w, e.workedOn, e.userId, { kind: 'Time', item: spoken(e.type), hours: hours(e.minutes), rate: money(e.rateCents), amount: money(labourOf(e.minutes!, e.rateCents)), note: said(e.note) })),
    ...used.map(({ e, wo: w, day: on }) => line(w, on, e.createdBy, { kind: 'Part', item: items.get(e.partId)?.name ?? null, quantity: e.quantity, unitCost: money(e.unitCostCents), amount: money(costOf(e.quantity, e.unitCostCents)) })),
    ...other.map(({ e, wo: w, day: on }) => line(w, on, e.createdBy, { kind: 'Other cost', item: e.description, amount: money(e.amountCents), vendor: shops.get(e.vendorId ?? '')?.name ?? null })),
  ].sort((x, y) => x.on.localeCompare(y.on) || x.number - y.number);
  return { total: lines.length, rows: lines.map((l) => l.cells) };
}

/** One row for each person who worked. */
export async function exportLabour(ctx: Ctx, ask: Ask): Promise<Found> {
  const t = timeEntries;
  const of = (type: TimeType) => sql<number>`coalesce(sum(${t.minutes}) filter (where ${t.type} = ${type}), 0)::float8`;
  const rows = await ctx.db
    .select({
      userId: t.userId,
      orders: sql<number>`count(distinct ${t.workorderId})::int`,
      work: of('work'),
      travel: of('travel'),
      other: of('other'),
      minutes: sql<number>`sum(${t.minutes})::float8`,
      cents: sql<number>`sum(round(${t.minutes} * coalesce(${t.rateCents}, 0) / 60.0))::float8`,
    })
    .from(t)
    .innerJoin(workorders, eq(workorders.id, t.workorderId))
    .where(and(scoped(ctx, workorders), isNull(t.deletedAt), isNotNull(t.minutes), onDays(t.workedOn, ask), ...filterWhere(ctx, orderSpec.filters, ask.settings.filter)))
    .groupBy(t.userId);
  const ids = rows.map((r) => r.userId);
  const people = await personRefs(ctx, ids);
  const belongs = ids.length ? await ctx.db.select({ userId: teamMembers.userId, name: teams.name }).from(teamMembers).innerJoin(teams, eq(teams.id, teamMembers.teamId)).where(and(scoped(ctx, teams), inArray(teamMembers.userId, ids))).orderBy(asc(teams.name)) : [];
  const teamsOf = Map.groupBy(belongs, (b) => b.userId);
  const all = rows.reduce((sum, r) => sum + r.minutes, 0);
  return {
    total: rows.length,
    rows: rows.sort((x, y) => y.minutes - x.minutes).map((r) => ({
      person: people.get(r.userId)?.name ?? null,
      teams: names(teamsOf.get(r.userId) ?? []),
      orders: r.orders,
      work: hours(r.work),
      travel: hours(r.travel),
      other: hours(r.other),
      hours: hours(r.minutes),
      share: Math.round((r.minutes / all) * 1000) / 10,
      amount: money(r.cents),
    })),
  };
}
