import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { holds, matches, type Moment } from '../../../shared/automation';
import type { Action, ActionResult, RunOutcome } from '../../../shared/contracts/automation';
import { valueText } from '../../../shared/meters';
import { addDays } from '../../../shared/recurrence';
import { recordActivity } from '../../core/activity';
import { asSystem, type Ctx, inTx, scoped } from '../../core/context';
import { AppError } from '../../core/errors';
import { personRefs } from '../../core/people';
import { assets } from '../../db/schema/assets';
import { automationRuns, automations } from '../../db/schema/automations';
import { locations } from '../../db/schema/locations';
import { requests } from '../../db/schema/requests';
import { teams } from '../../db/schema/teams';
import { templates } from '../../db/schema/templates';
import { changeAssetStatus } from '../assets/service';
import type { MeterRow, ReadingRow } from '../meters/readings';
import { tellChosen } from '../notifications/about';
import { insertRequest } from '../requests/service';
import { templateFor } from '../templates/service';
import { wallClock } from '../workorders/dates';
import { living } from '../workorders/repeat';
import { insertWorkOrder } from '../workorders/service';

type Row = typeof automations.$inferSelect;
type Done = Omit<ActionResult, 'kind' | 'ok'>;
const HOUR_MS = 3600_000;
const STATUS_NAME = { online: 'Online', offline: 'Offline', do_not_track: 'Do Not Track' };

/** Where a meter is, without what has been deleted. An asset's own place stands in for a missing one. */
async function placeOf(ctx: Ctx, meter: MeterRow) {
  const [asset] = meter.assetId ? await ctx.db.select().from(assets).where(and(scoped(ctx, assets), eq(assets.id, meter.assetId))) : [];
  const there = await living(ctx, locations, [meter.locationId, asset?.locationId ?? null]);
  const locationId = [meter.locationId, asset?.locationId].find((id) => id && there.has(id)) ?? null;
  return { asset: asset ?? null, locationId };
}
type Place = Awaited<ReturnType<typeof placeOf>>;

async function act(tx: Ctx, automation: Row, action: Action, meter: MeterRow, reading: ReadingRow, { asset, locationId }: Place): Promise<Done> {
  const said = `${meter.name}: ${valueText(reading.value, meter.unit)}`;
  const withReading = (text: string | undefined) => [text, said].filter(Boolean).join('\n\n');
  const where = { ...(asset ? { assetId: asset.id } : {}), ...(locationId ? { locationId } : {}) };
  switch (action.kind) {
    case 'create_workorder': {
      const { templateId, title, description, priority, dueInDays } = action;
      const there = templateId && (await living(tx, templates, [templateId])).has(templateId);
      // What a template asks people to fill in does not hold an automation back.
      const start: Partial<Awaited<ReturnType<typeof templateFor>>['values']> = there ? (await templateFor(tx, templateId)).values : {};
      const people = await personRefs(tx, action.assigneeIds);
      const assigneeIds = action.assigneeIds.filter((id) => people.get(id)?.active);
      const teamIds = [...(await living(tx, teams, action.teamIds))];
      const chosen = assigneeIds.length || teamIds.length ? { assigneeIds, teamIds } : {};
      const made = await insertWorkOrder(tx, {
        ...start,
        ...where,
        ...chosen,
        title,
        description: withReading(description || start.description),
        ...(priority === 'none' && there ? {} : { priority }),
        ...(dueInDays === null ? {} : { dueDate: addDays(wallClock(tx.now(), tx.timeZone).date, dueInDays) }),
      }, { automationId: automation.id, templateId: there ? templateId : null });
      return { message: templateId && !there ? 'The template was deleted, so the work order was made without it.' : '', ref: { type: 'workorder', id: made.id, number: made.number } };
    }
    case 'create_request': {
      const { title, description, priority } = action;
      const id = await insertRequest(tx, { ...where, title, description: withReading(description), priority }, { automationId: automation.id });
      const [made] = await tx.db.select({ number: requests.number }).from(requests).where(eq(requests.id, id));
      return { message: '', ref: { type: 'request', id, number: made!.number } };
    }
    case 'change_asset_status': {
      if (!asset) throw new AppError('invalid', 'The meter no longer belongs to an asset.');
      const { status, downtimeType, reason } = action;
      await changeAssetStatus(tx, asset.id, { status, ...(status === 'offline' ? { downtimeType, reason: reason || null } : { downtimeType: null, reason: null }), note: `${automation.name}. ${said}` });
      return { message: '', ref: null };
    }
    case 'notify': {
      const told = await tellChosen(tx, 'automation', { subjectType: 'meter', subjectId: meter.id, title: said, detail: action.message, path: `/meters/${meter.id}` }, 'meter.view', action);
      if (!told) throw new AppError('invalid', 'Nobody who was chosen can be told any more.');
      return { message: '', ref: null };
    }
  }
}

/** Why it is held back, or nothing. */
async function heldBack(tx: Ctx, automation: Row, moment: Moment): Promise<string> {
  const failed = automation.conditions.find((c) => !holds(c, moment));
  if (failed?.kind === 'hours') return 'It was outside the chosen days and hours.';
  if (failed) return moment.assetStatus ? `The asset was ${STATUS_NAME[moment.assetStatus]}.` : 'The meter does not belong to an asset.';
  if (automation.throttleHours === null) return '';
  const [last] = await tx.db.select().from(automationRuns).where(and(eq(automationRuns.automationId, automation.id), eq(automationRuns.outcome, 'ran'))).orderBy(desc(automationRuns.at)).limit(1);
  const soon = last && tx.now().getTime() - last.at.getTime() < automation.throttleHours * HOUR_MS;
  return soon ? `It ran less than ${automation.throttleHours} ${automation.throttleHours === 1 ? 'hour' : 'hours'} before.` : '';
}

/** Each action is saved or given up on its own, so that a reading is never lost over one. */
async function doAll(tx: Ctx, automation: Row, meter: MeterRow, reading: ReadingRow, place: Place): Promise<ActionResult[]> {
  const results: ActionResult[] = [];
  for (const action of automation.actions) {
    try {
      results.push({ kind: action.kind, ok: true, ...(await inTx(tx, (inner) => act(inner, automation, action, meter, reading, place))) });
    } catch (err) {
      if (!(err instanceof AppError)) console.error(`An action of automation ${automation.id} failed.`, err);
      results.push({ kind: action.kind, ok: false, message: err instanceof AppError ? err.message : 'Something went wrong.', ref: null });
    }
  }
  return results;
}

/** For a new last reading, or one whose value was corrected. Each automation runs at most once for it. */
export async function runAutomations(ctx: Ctx, meter: MeterRow, reading: ReadingRow): Promise<void> {
  // Nobody did it: the reading may come from someone who could not do these things, and people should be told of them too.
  const tx = asSystem(ctx);
  const waiting = await tx.db
    .select()
    .from(automations)
    .where(and(scoped(tx, automations), eq(automations.enabled, true), sql`${automations.triggers} @> ${JSON.stringify([{ meterId: meter.id }])}::jsonb`))
    .orderBy(asc(automations.createdAt), asc(automations.id));
  for (const automation of waiting) {
    if (!automation.triggers.some((t) => t.meterId === meter.id && matches(t, reading.value))) continue;
    const [before] = await tx.db.select().from(automationRuns).where(and(eq(automationRuns.automationId, automation.id), eq(automationRuns.readingId, reading.id)));
    if (before?.outcome === 'ran') continue;
    // Looked up each time: the one before may have changed the asset.
    const place = await placeOf(tx, meter);
    const { date, time } = wallClock(reading.at, tx.timeZone);
    const reason = await heldBack(tx, automation, { assetStatus: place.asset?.status ?? null, weekday: new Date(`${date}T00:00:00Z`).getUTCDay(), time });
    const results = reason ? [] : await doAll(tx, automation, meter, reading, place);
    const outcome: RunOutcome = reason ? 'skipped' : results.some((r) => r.ok) ? 'ran' : 'failed';
    const run = { at: tx.now(), outcome, reason, results };
    await tx.db.insert(automationRuns).values({ organizationId: tx.orgId, automationId: automation.id, readingId: reading.id, ...run })
      .onConflictDoUpdate({ target: [automationRuns.automationId, automationRuns.readingId], set: run });
    await recordActivity(tx, { subjectType: 'automation', subjectId: automation.id, verb: outcome });
  }
}
