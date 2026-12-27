import { and, between, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { addDays } from '../../../shared/recurrence';
import type { Clock } from '../../core/clock';
import { inTx, systemContext } from '../../core/context';
import type { EventBus } from '../../core/events';
import type { Db } from '../../db/client';
import { notifications } from '../../db/schema/notifications';
import { organizations } from '../../db/schema/org';
import { workorders } from '../../db/schema/workorders';
import { dueInstant, wallClock } from '../workorders/dates';
import { aboutWorkOrder, assignedPeople, seeing } from './about';
import { notify } from './notify';

const DAY_MS = 86_400_000;
const LATEST = 2 * DAY_MS;

type Row = Pick<typeof workorders.$inferSelect, 'dueDate' | 'dueTime' | 'createdAt'>;

/** Which reminder is due now, if any: a day ahead, in the morning when there is no time, and once it is late. */
function reminderFor({ dueDate, dueTime, createdAt }: Row, now: Date, timeZone: string): 'due_soon' | 'overdue' | null {
  const due = dueInstant(dueDate!, dueTime, timeZone).getTime();
  if (now.getTime() >= due) return now.getTime() < due + LATEST ? 'overdue' : null;
  const soon = dueTime ? due - DAY_MS : dueInstant(addDays(dueDate!, -1), '08:00', timeZone).getTime();
  // Whoever made or got it after that moment knows already.
  return now.getTime() >= soon && createdAt.getTime() < soon ? 'due_soon' : null;
}

/** Looks for work that is about to be late or has just become so. Safe to run as often as wanted. */
export async function sendReminders(deps: { db: Db; clock: Clock; events: EventBus; baseUrl: string }): Promise<void> {
  const { db, clock } = deps;
  for (const { id: orgId, timeZone } of await db.select({ id: organizations.id, timeZone: organizations.timeZone }).from(organizations)) {
    const now = clock.now();
    const today = wallClock(now, timeZone).date;
    const occasion = (w: Row) => `${w.dueDate} ${w.dueTime ?? ''}`;
    const near = await db
      .select()
      .from(workorders)
      .where(and(eq(workorders.organizationId, orgId), isNull(workorders.deletedAt), ne(workorders.status, 'done'), isNotNull(workorders.dueDate), between(workorders.dueDate, addDays(today, -3), addDays(today, 2))));
    for (const w of near) {
      const type = reminderFor(w, now, timeZone);
      if (!type) continue;
      const sent = await db.$count(notifications, and(eq(notifications.subjectId, w.id), eq(notifications.type, type), sql`${notifications.occasion} = ${occasion(w)}`));
      if (sent) continue;
      const ctx = systemContext(deps, { id: orgId, timeZone });
      await inTx(ctx, async (tx) => {
        const assigned = await seeing(tx, w.id, await assignedPeople(tx, w.id));
        await notify(tx, type, { ...aboutWorkOrder(w), occasion: occasion(w) }, assigned.length ? assigned : await seeing(tx, w.id, [w.createdBy]));
      });
    }
  }
}
