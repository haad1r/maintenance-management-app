import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FilledProcedure, GivenAnswer } from '../../../shared/contracts/workorder';
import { type Answer, type Answers, fieldsOf, isAnswer, isAnswered, missingFields } from '../../../shared/procedure';
import { recordActivity } from '../../core/activity';
import { inTx, scoped, type Ctx } from '../../core/context';
import { findRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { personRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { invalid, notFound } from '../../core/records';
import type { Changes } from '../../db/schema/activity';
import { procedureAnswers } from '../../db/schema/answers';
import { meterReadings, meters } from '../../db/schema/meters';
import { procedures, procedureVersions } from '../../db/schema/procedures';
import { workorders } from '../../db/schema/workorders';
import { correctReading, recordReading, takeBack } from '../meters/readings';
import { filesOf, linkFiles, requireFiles } from '../files/service';
import { latestVersionId, namesIn } from '../procedures/service';

type Row = typeof workorders.$inferSelect;
type Used = { version: typeof procedureVersions.$inferSelect; name: string; deletedAt: Date | null };

/** The versions that work orders use, with what their procedure is called now. */
export async function versionsById(ctx: Ctx, ids: (string | null)[]): Promise<Map<string, Used>> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  if (!wanted.length) return new Map();
  const rows = await ctx.db
    .select({ version: procedureVersions, name: procedures.name, deletedAt: procedures.deletedAt })
    .from(procedureVersions)
    .innerJoin(procedures, eq(procedures.id, procedureVersions.procedureId))
    .where(and(eq(procedureVersions.organizationId, ctx.orgId), inArray(procedureVersions.id, wanted)));
  return new Map(rows.map((r) => [r.version.id, r]));
}

/** Gives a work order the newest version. One that has the procedure already keeps the version it has. */
export async function setProcedure(ctx: Ctx, wo: Pick<Row, 'id' | 'status' | 'procedureVersionId'>, procedureId: string | null | undefined): Promise<Changes> {
  if (procedureId === undefined) return {};
  const before = (await versionsById(ctx, [wo.procedureVersionId])).get(wo.procedureVersionId ?? '');
  if ((before?.version.procedureId ?? null) === procedureId) return {};
  if (wo.status === 'done') throw invalid('procedureId', 'Reopen this work order to change its procedure.');
  const [chosen] = procedureId ? await ctx.db.select().from(procedures).where(and(scoped(ctx, procedures), eq(procedures.id, procedureId))) : [];
  const versionId = chosen ? await latestVersionId(ctx, chosen) : null;
  if (procedureId && !versionId) throw invalid('procedureId', 'This is no longer available. Choose another from the list.');
  await ctx.db.update(workorders).set({ procedureVersionId: versionId }).where(eq(workorders.id, wo.id));
  return { procedureId: { from: before?.name ?? null, to: chosen?.name ?? null } };
}

/** What the next repeat uses: the newest questions, or the ones it had if the procedure is gone. */
export async function nextVersionId(ctx: Ctx, versionId: string | null): Promise<string | null> {
  if (!versionId) return null;
  const [row] = await ctx.db
    .select({ procedure: procedures })
    .from(procedureVersions)
    .innerJoin(procedures, eq(procedures.id, procedureVersions.procedureId))
    .where(and(eq(procedureVersions.organizationId, ctx.orgId), eq(procedureVersions.id, versionId)));
  return row && !row.procedure.deletedAt ? await latestVersionId(ctx, row.procedure) : versionId;
}

const answersOn = (wo: Pick<Row, 'id' | 'procedureVersionId'>) => and(eq(procedureAnswers.workorderId, wo.id), eq(procedureAnswers.versionId, wo.procedureVersionId!));

/** Refuses to finish work, or work inside it, while something still has to be filled in. */
export async function requireFilledIn(ctx: Ctx, main: Row, subs: Row[]): Promise<void> {
  const versions = await versionsById(ctx, [main, ...subs].map((w) => w.procedureVersionId));
  for (const wo of [main, ...subs]) {
    const version = versions.get(wo.procedureVersionId ?? '')?.version;
    if (!version || wo.status === 'done') continue;
    const rows = await ctx.db.select().from(procedureAnswers).where(answersOn(wo));
    const answers: Answers = Object.fromEntries(rows.map((r) => [r.fieldId, r.value]));
    const [first, ...others] = missingFields(version.items, answers);
    if (!first) continue;
    if (wo !== main) throw new AppError('invalid', `Sub-work order #${wo.number} still has required fields to fill in.`);
    const more = others.length && ` and ${others.length} more required ${others.length === 1 ? 'field' : 'fields'}`;
    throw new AppError('invalid', `Fill in “${first.label}”${more || ''} first.`);
  }
}

async function given(ctx: Ctx, rows: (typeof procedureAnswers.$inferSelect)[]): Promise<Record<string, GivenAnswer>> {
  const people = await personRefs(ctx, rows.map((r) => r.answeredBy));
  const files = await filesOf(ctx, 'answer', rows.map((r) => r.id));
  return Object.fromEntries(rows.map((r) => {
    const { pictures, files: others } = files.get(r.id)!;
    return [r.fieldId, { value: r.value, files: [...pictures, ...others], by: people.get(r.answeredBy ?? '') ?? null, at: r.answeredAt }];
  }));
}

export async function readProcedure(ctx: Ctx, workorderId: string): Promise<FilledProcedure> {
  requirePermission(ctx, 'workorder.view');
  const wo = await findRecord(ctx, workorders, workorderId);
  const found = (await versionsById(ctx, [wo.procedureVersionId])).get(wo.procedureVersionId ?? '');
  if (!found) throw notFound();
  const { version, name, deletedAt } = found;
  const correctives = await ctx.db
    .select({ id: workorders.id, number: workorders.number, title: workorders.title, status: workorders.status, fieldId: workorders.correctiveField })
    .from(workorders)
    .where(and(scoped(ctx, workorders), eq(workorders.correctiveOf, workorderId)))
    .orderBy(asc(workorders.number));
  return {
    id: version.procedureId,
    name,
    deleted: deletedAt !== null,
    version: version.number,
    items: version.items,
    scoring: version.scoring,
    goal: version.goal,
    ...(await namesIn(ctx, version.items)),
    files: (await filesOf(ctx, 'procedure_version', [version.id])).get(version.id)!.files,
    answers: await given(ctx, await ctx.db.select().from(procedureAnswers).where(answersOn(wo))),
    correctives,
  };
}

/** The reading that belongs to an answer: made, corrected or taken back with it. A deleted meter takes none. */
async function keepReading(tx: Ctx, workorderId: string, fieldId: string, meterId: string, value: number | null): Promise<void> {
  const [meter] = await tx.db.select().from(meters).where(and(scoped(tx, meters), eq(meters.id, meterId))).for('update');
  if (!meter) return;
  const [before] = await tx.db.select().from(meterReadings).where(and(scoped(tx, meterReadings), eq(meterReadings.meterId, meterId), eq(meterReadings.workorderId, workorderId), eq(meterReadings.fieldId, fieldId)));
  if (value === null) return before && takeBack(tx, before);
  if (!before) await recordReading(tx, meter, { value, note: '', workorderId, fieldId });
  else if (before.value !== value) await correctReading(tx, before, { value });
}

/** One field at a time, so people can fill in the same procedure together. */
export async function saveAnswer(ctx: Ctx, workorderId: string, fieldId: string, value: Answer): Promise<{ answer: GivenAnswer | null }> {
  requirePermission(ctx, 'workorder.change_status');
  const rows = await inTx(ctx, async (tx) => {
    const wo = await findRecord(tx, workorders, workorderId, true);
    if (wo.status === 'done') throw new AppError('invalid', 'Reopen this work order to change its answers.');
    const version = (await versionsById(tx, [wo.procedureVersionId])).get(wo.procedureVersionId ?? '')?.version;
    const field = version && fieldsOf(version.items).find((f) => f.id === fieldId);
    if (!version || !field) throw new AppError('invalid', 'This work order has another procedure now. Open it again to see it.');
    if (!isAnswer(field, value)) throw invalid('value', 'This answer does not fit the field.');
    const where = and(answersOn(wo), eq(procedureAnswers.fieldId, fieldId));
    const [before] = await tx.db.select().from(procedureAnswers).where(where);
    const answered = isAnswered(value);
    if (!answered && !before) return [];
    const given = { value: value as Exclude<Answer, null>, answeredBy: tx.userId, answeredAt: tx.now() };
    const [row] = !before
      ? await tx.db.insert(procedureAnswers).values({ organizationId: tx.orgId, workorderId, versionId: version.id, fieldId, ...given }).returning()
      : answered
        ? await tx.db.update(procedureAnswers).set(given).where(eq(procedureAnswers.id, before.id)).returning()
        : await tx.db.delete(procedureAnswers).where(eq(procedureAnswers.id, before.id)).returning();
    if (field.type === 'files' || field.type === 'signature') {
      const ids = answered ? (value as string[]) : [];
      await requireFiles(tx, 'value', ids, field.type === 'signature');
      await linkFiles(tx, 'answer', row!.id, { files: ids });
    }
    if (field.type === 'meter' && field.meterId) await keepReading(tx, workorderId, field.id, field.meterId, answered ? (value as number) : null);
    await tx.db.update(workorders).set({ updatedAt: tx.now() }).where(eq(workorders.id, workorderId));
    await recordActivity(tx, { subjectType: 'workorder', subjectId: workorderId, verb: 'answered', changes: { field: { from: null, to: field.label } } });
    return answered ? [row!] : [];
  });
  return { answer: (await given(ctx, rows))[fieldId] ?? null };
}
