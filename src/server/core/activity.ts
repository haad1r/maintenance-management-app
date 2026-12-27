import { activity, type Changes, type SubjectType } from '../db/schema/activity';
import type { Ctx } from './context';
import { publish } from './events';
import { eventOf } from '../../shared/webhooks';
import { tellWebhooks } from './webhooks';
import { requestAudience, workOrderAudience } from './visibility';

/**
 * Call inside the same `inTx` as the change it describes. Also tells open screens, once it is saved.
 * `alsoTell` adds people who could see a work order until this change, so it leaves their screens.
 * Returns the entry's place in the history.
 */
export async function recordActivity(
  ctx: Ctx,
  e: { subjectType: SubjectType; subjectId: string; verb: string; changes?: Changes; audience?: string[]; alsoTell?: string[] },
): Promise<number> {
  const { audience, alsoTell = [], ...entry } = e;
  const [row] = await ctx.db.insert(activity).values({ ...entry, organizationId: ctx.orgId, actorId: ctx.userId || null, guestName: ctx.guest ?? null, createdAt: ctx.now() }).returning({ seq: activity.seq });
  const event = eventOf(e.subjectType, e.verb);
  if (event) await tellWebhooks(ctx, { event, subject: { type: e.subjectType, id: e.subjectId }, ...(e.changes ? { changes: e.changes } : {}) });
  const seers = audience ?? (e.subjectType === 'workorder' ? await workOrderAudience(ctx, e.subjectId) : e.subjectType === 'request' ? await requestAudience(ctx, e.subjectId) : undefined);
  publish(ctx, { type: e.verb, subjectType: e.subjectType, subjectId: e.subjectId, ...(seers ? { audience: [...new Set([...seers, ...alsoTell])] } : {}) });
  return row!.seq;
}
