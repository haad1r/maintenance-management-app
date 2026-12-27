import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import type { addReading, Reading, updateReading } from '../../../shared/contracts/meter';
import type { Page } from '../../../shared/filters';
import { readingDue } from '../../../shared/meters';
import { recordActivity } from '../../core/activity';
import { type Ctx, inTx, scoped } from '../../core/context';
import { findRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import type { ListParams } from '../../core/listing';
import { personRefs } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { invalid, notFound } from '../../core/records';
import type { Changes } from '../../db/schema/activity';
import { procedureAnswers } from '../../db/schema/answers';
import { meterReadings, meters } from '../../db/schema/meters';
import { workorders } from '../../db/schema/workorders';
import { runAutomations } from '../automations/run';
import { runPlansOn } from '../plans/schedule';
import { wallClock } from '../workorders/dates';

export type MeterRow = typeof meters.$inferSelect;
export type ReadingRow = typeof meterReadings.$inferSelect;

/** Clocks differ a little. */
const SLIP_MS = 120_000;

const live = (ctx: Ctx, meterId: string) => and(scoped(ctx, meterReadings), eq(meterReadings.meterId, meterId));

/** The one taken last, not the one entered last. */
export const latestReading = async (ctx: Ctx, meterId: string): Promise<ReadingRow | null> =>
  (await ctx.db.select().from(meterReadings).where(live(ctx, meterId)).orderBy(desc(meterReadings.at), desc(meterReadings.seq)).limit(1))[0] ?? null;

/** Works out what the meter says about itself, after a change to its readings or frequency. */
export async function settleMeter(tx: Ctx, meterId: string): Promise<ReadingRow | null> {
  const last = await latestReading(tx, meterId);
  const [meter] = await tx.db.select().from(meters).where(eq(meters.id, meterId));
  const nextDue = readingDue(meter!.frequency, wallClock(last?.at ?? meter!.createdAt, tx.timeZone).date);
  await tx.db.update(meters).set({ lastValue: last?.value ?? null, lastAt: last?.at ?? null, nextDue }).where(eq(meters.id, meterId));
  return last;
}

async function present(ctx: Ctx, rows: ReadingRow[]): Promise<Reading[]> {
  const people = await personRefs(ctx, rows.map((r) => r.by));
  const ids = rows.map((r) => r.workorderId).filter((id) => id !== null);
  const seen = ids.length && can(ctx, 'workorder.view')
    ? await ctx.db.select({ id: workorders.id, number: workorders.number }).from(workorders).where(and(scoped(ctx, workorders), inArray(workorders.id, ids)))
    : [];
  return rows.map(({ id, value, at, note, by, workorderId, fieldId }) => ({
    id, value, at, note,
    by: people.get(by ?? '') ?? null,
    workOrder: seen.find((w) => w.id === workorderId) ?? null,
    answer: fieldId !== null,
  }));
}

function checkTime(ctx: Ctx, at: Date) {
  if (at.getTime() > ctx.now().getTime() + SLIP_MS) throw invalid('at', 'Choose a time that has passed.');
}

/** Gives what is now the last reading. */
async function changed(tx: Ctx, meterId: string, verb: string, changes: Changes): Promise<ReadingRow | null> {
  const last = await settleMeter(tx, meterId);
  await recordActivity(tx, { subjectType: 'meter', subjectId: meterId, verb, changes });
  await runPlansOn(tx, meterId);
  return last;
}

/** Only the newest reading says how things are now. One entered late does not set anything off. */
async function act(tx: Ctx, meter: MeterRow, row: ReadingRow, last: ReadingRow | null): Promise<void> {
  if (last?.id === row.id) await runAutomations(tx, meter, row);
}

type NewReading = z.output<typeof addReading> & { workorderId?: string; fieldId?: string };

/** The only way a reading is added. Call inside `inTx`, with a meter that was found and locked. */
export async function recordReading(tx: Ctx, meter: MeterRow, { value, note, at = tx.now(), workorderId, fieldId }: NewReading): Promise<ReadingRow> {
  checkTime(tx, at);
  const [row] = await tx.db
    .insert(meterReadings)
    .values({ organizationId: tx.orgId, meterId: meter.id, value, note, at, by: tx.userId || null, workorderId: workorderId ?? null, fieldId: fieldId ?? null })
    .returning();
  await act(tx, meter, row!, await changed(tx, meter.id, 'reading_added', { value: { from: null, to: value } }));
  return row!;
}

export async function correctReading(tx: Ctx, before: ReadingRow, patch: z.output<typeof updateReading>): Promise<ReadingRow> {
  if (patch.at) checkTime(tx, patch.at);
  if (!Object.values(patch).some((v) => v !== undefined)) return before;
  const [row] = await tx.db.update(meterReadings).set(patch).where(eq(meterReadings.id, before.id)).returning();
  const last = await changed(tx, before.meterId, 'reading_changed', { value: { from: before.value, to: row!.value } });
  if (row!.value !== before.value) await act(tx, await findRecord(tx, meters, before.meterId), row!, last);
  return row!;
}

export async function takeBack(tx: Ctx, row: ReadingRow): Promise<void> {
  await tx.db.update(meterReadings).set({ deletedAt: tx.now() }).where(eq(meterReadings.id, row.id));
  await changed(tx, row.meterId, 'reading_removed', { value: { from: row.value, to: null } });
}

export async function listReadings(ctx: Ctx, meterId: string, { limit, offset }: ListParams): Promise<Page<Reading>> {
  requirePermission(ctx, 'meter.view');
  await findRecord(ctx, meters, meterId);
  const where = live(ctx, meterId);
  const rows = await ctx.db.select().from(meterReadings).where(where).orderBy(desc(meterReadings.at), desc(meterReadings.seq)).limit(limit).offset(offset);
  return { items: await present(ctx, rows), total: await ctx.db.$count(meterReadings, where) };
}

export async function enterReading(ctx: Ctx, meterId: string, input: z.output<typeof addReading>): Promise<Reading> {
  requirePermission(ctx, 'meter.view');
  requirePermission(ctx, 'meter.record');
  const row = await inTx(ctx, async (tx) => recordReading(tx, await findRecord(tx, meters, meterId, true), input));
  return (await present(ctx, [row]))[0]!;
}

/** Whether it can still be changed where it was recorded: not once that work or its procedure has gone. */
async function answersWork(tx: Ctx, { workorderId, fieldId }: ReadingRow): Promise<boolean> {
  if (!workorderId || !fieldId) return false;
  const rows = await tx.db
    .select({ id: workorders.id })
    .from(workorders)
    .innerJoin(procedureAnswers, and(eq(procedureAnswers.workorderId, workorders.id), eq(procedureAnswers.versionId, workorders.procedureVersionId), eq(procedureAnswers.fieldId, fieldId)))
    .where(and(eq(workorders.organizationId, tx.orgId), isNull(workorders.deletedAt), eq(workorders.id, workorderId)));
  return rows.length > 0;
}

/** Finds one that this person may change. */
async function ownReading(tx: Ctx, meterId: string, id: string): Promise<ReadingRow> {
  await findRecord(tx, meters, meterId, true);
  const [row] = await tx.db.select().from(meterReadings).where(and(live(tx, meterId), eq(meterReadings.id, id)));
  if (!row) throw notFound();
  if (!can(tx, 'meter.edit_any') && !(row.by === tx.userId && can(tx, 'meter.record'))) throw new AppError('forbidden', 'You can only change readings that you recorded.');
  if (await answersWork(tx, row)) throw new AppError('invalid', 'This reading was recorded on a work order. Change it in the procedure there.');
  return row;
}

export async function changeReading(ctx: Ctx, meterId: string, id: string, patch: z.output<typeof updateReading>): Promise<Reading> {
  requirePermission(ctx, 'meter.view');
  const row = await inTx(ctx, async (tx) => correctReading(tx, await ownReading(tx, meterId, id), patch));
  return (await present(ctx, [row]))[0]!;
}

export async function removeReading(ctx: Ctx, meterId: string, id: string): Promise<void> {
  requirePermission(ctx, 'meter.view');
  await inTx(ctx, async (tx) => takeBack(tx, await ownReading(tx, meterId, id)));
}
