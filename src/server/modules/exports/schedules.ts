import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import type { z } from 'zod';
import { type ExportSchedule, exportSearch, type scheduleInput } from '../../../shared/contracts/export';
import { exportDef, type ExportKind } from '../../../shared/exports';
import { addDays } from '../../../shared/recurrence';
import { resolveRange } from '../../../shared/reports';
import type { Clock } from '../../core/clock';
import { type Ctx, inTx, scoped, systemContext } from '../../core/context';
import type { EventBus } from '../../core/events';
import { queueEmail } from '../../core/outbox';
import { personRefs, requireActivePeople } from '../../core/people';
import { can, requirePermission } from '../../core/permissions';
import { notFound } from '../../core/records';
import { permissionsOf } from '../../core/visibility';
import type { Db } from '../../db/client';
import { users } from '../../db/schema/auth';
import { exportSchedules } from '../../db/schema/exportschedules';
import { memberships, organizations } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';
import { dueInstant, wallClock } from '../workorders/dates';

type Row = typeof exportSchedules.$inferSelect;
type Input = z.output<typeof scheduleInput>;
type When = Pick<Row, 'every' | 'weekday' | 'monthDay' | 'time'>;

function fallsOn({ every, weekday, monthDay }: When, date: string): boolean {
  if (every === 'day') return true;
  if (every === 'week') return (new Date(`${date}T00:00Z`).getUTCDay() || 7) === weekday;
  const isLast = addDays(date, 1).endsWith('-01');
  const day = Number(date.slice(8));
  return day === monthDay || (isLast && day < monthDay!);
}

const dateText = (date: string, format: string) => format.replace('YYYY', date.slice(0, 4)).replace('MM', date.slice(5, 7)).replace('DD', date.slice(8));

/** The first time after a moment, on the clock there. */
export function nextTime(when: When, after: Date, timeZone: string): Date {
  for (let date = wallClock(after, timeZone).date; ; date = addDays(date, 1)) {
    const at = dueInstant(date, when.time, timeZone);
    if (at > after && fallsOn(when, date)) return at;
  }
}

/** Who among these people is here and may see a kind of list. */
async function ableTo(ctx: Ctx, ids: string[]): Promise<(userId: string, kind: ExportKind) => boolean> {
  const rows = ids.length ? await ctx.db.select({ id: memberships.userId, role: roles }).from(memberships).innerJoin(roles, eq(roles.id, memberships.roleId)).where(and(scoped(ctx, memberships), eq(memberships.status, 'active'), inArray(memberships.userId, ids))) : [];
  const may = new Map(rows.map((r) => [r.id, new Set(permissionsOf(r.role))]));
  return (userId, kind) => !!may.get(userId)?.has(exportDef(kind).needs);
}

async function present(ctx: Ctx, rows: Row[]): Promise<ExportSchedule[]> {
  const ids = [...new Set(rows.flatMap((r) => [r.createdBy, ...r.recipientIds]))];
  const people = await personRefs(ctx, ids);
  const able = await ableTo(ctx, ids);
  return rows.map(({ organizationId: _, createdBy, recipientIds, ...r }) => ({ ...r, createdBy: people.get(createdBy) ?? null, recipients: recipientIds.flatMap((id) => people.get(id) ?? []), unreached: recipientIds.filter((id) => !able(id, r.settings.kind)), ownerMayGet: able(createdBy, r.settings.kind) }));
}

/** One's own, and everyone's for those who run the organization. */
const mine = (ctx: Ctx, id?: string) =>
  and(scoped(ctx, exportSchedules), can(ctx, 'org.manage') ? undefined : eq(exportSchedules.createdBy, ctx.userId), id ? eq(exportSchedules.id, id) : undefined);

export async function listSchedules(ctx: Ctx): Promise<{ items: ExportSchedule[]; total: number }> {
  const items = await present(ctx, await ctx.db.select().from(exportSchedules).where(mine(ctx)).orderBy(asc(exportSchedules.name), asc(exportSchedules.id)));
  return { items, total: items.length };
}

const columnsOf = (ctx: Ctx, input: Input) => {
  const when = { every: input.every, weekday: input.every === 'week' ? input.weekday : null, monthDay: input.every === 'month' ? input.monthDay : null, time: input.time };
  return { ...input, ...when, nextAt: nextTime(when, ctx.now(), ctx.timeZone) };
};

export async function addSchedule(ctx: Ctx, input: Input): Promise<ExportSchedule> {
  requirePermission(ctx, exportDef(input.settings.kind).needs);
  await requireActivePeople(ctx, 'recipientIds', input.recipientIds);
  const rows = await ctx.db.insert(exportSchedules).values({ ...columnsOf(ctx, input), organizationId: ctx.orgId, createdBy: ctx.userId, createdAt: ctx.now() }).returning();
  return (await present(ctx, rows))[0]!;
}

export const changeSchedule = (ctx: Ctx, id: string, input: Input): Promise<ExportSchedule> =>
  inTx(ctx, async (tx) => {
    requirePermission(tx, exportDef(input.settings.kind).needs);
    const [before] = await tx.db.select().from(exportSchedules).where(mine(tx, id));
    if (!before) throw notFound();
    await requireActivePeople(tx, 'recipientIds', input.recipientIds, before.recipientIds);
    // Whoever takes over from someone who left, or may no longer see the list, keeps it going.
    const left = !(await ableTo(tx, [before.createdBy]))(before.createdBy, input.settings.kind);
    const rows = await tx.db.update(exportSchedules).set({ ...columnsOf(tx, input), ...(left ? { createdBy: tx.userId } : {}) }).where(eq(exportSchedules.id, id)).returning();
    return (await present(tx, rows))[0]!;
  });

export async function removeSchedule(ctx: Ctx, id: string): Promise<void> {
  const gone = await ctx.db.delete(exportSchedules).where(mine(ctx, id)).returning({ id: exportSchedules.id });
  if (!gone.length) throw notFound();
}

/** Tells people that their exports are ready. Each opens what they may see themselves, so nothing is in the email but a link. */
export async function sendExports(deps: { db: Db; clock: Clock; events: EventBus; baseUrl: string }): Promise<void> {
  const { db, clock, baseUrl } = deps;
  const now = clock.now();
  const due = await db.select({ id: exportSchedules.id, org: organizations }).from(exportSchedules).innerJoin(organizations, eq(organizations.id, exportSchedules.organizationId)).where(and(eq(exportSchedules.active, true), lte(exportSchedules.nextAt, now)));
  for (const { id, org } of due) {
    await inTx(systemContext(deps, org), async (tx) => {
      const [s] = await tx.db.select().from(exportSchedules).where(and(eq(exportSchedules.id, id), eq(exportSchedules.active, true), lte(exportSchedules.nextAt, now)));
      if (!s) return;
      const { title, dated } = exportDef(s.settings.kind);
      const able = await ableTo(tx, [s.createdBy, ...s.recipientIds]);
      // Nobody is left to change or stop it, so it stops by itself.
      if (!able(s.createdBy, s.settings.kind)) return void (await tx.db.update(exportSchedules).set({ active: false }).where(eq(exportSchedules.id, id)));
      const readers = s.recipientIds.filter((userId) => able(userId, s.settings.kind));
      await tx.db.update(exportSchedules).set({ nextAt: nextTime(s, now, org.timeZone), ...(readers.length ? { lastSentAt: now } : {}) }).where(eq(exportSchedules.id, id));
      // The days as they are now, so that the link shows the same whenever it is opened.
      const range = resolveRange(s.settings.range, wallClock(now, org.timeZone).date);
      const about = dated ? `${title}, ${dateText(range.from, org.dateFormat)} - ${dateText(range.to, org.dateFormat)}` : title;
      for (const userId of readers) {
        const [person] = await tx.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
        await queueEmail({ db: tx.db, orgId: org.id }, {
          to: person!.email,
          subject: `${s.name} is ready`,
          text: `“${s.name}” (${about}) is ready at ${org.name}.\n\nOpen it to look at it, download it as a spreadsheet or print it:\n${baseUrl}/reporting/exports?${exportSearch({ ...s.settings, range })}\n\nYou get this because someone put you on its schedule.`,
        });
      }
    });
  }
}
