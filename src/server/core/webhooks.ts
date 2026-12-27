import { randomUUID } from 'node:crypto';
import { and, arrayContains, eq } from 'drizzle-orm';
import type { WebhookEvent } from '../../shared/webhooks';
import type { Changes, SubjectType } from '../db/schema/activity';
import { webhookDeliveries, webhooks } from '../db/schema/integrations';
import type { Ctx } from './context';

export interface Told {
  event: WebhookEvent | 'test';
  subject: { type: SubjectType; id: string } | null;
  changes?: Changes;
}

/** One message as it is sent. Its id stays the same when it is tried again. */
export function delivery(webhookId: string, now: Date, { event, subject, changes = {} }: Told) {
  const id = randomUUID();
  return { id, webhookId, event, body: JSON.stringify({ id, event, at: now.toISOString(), subject, changes }), nextAt: now, createdAt: now };
}

/** Call inside the transaction of the change, so that it is sent exactly when the change is saved. */
export async function tellWebhooks(ctx: Ctx, told: Told & { event: WebhookEvent }): Promise<void> {
  const wanting = await ctx.db.select({ id: webhooks.id }).from(webhooks).where(and(eq(webhooks.organizationId, ctx.orgId), eq(webhooks.active, true), arrayContains(webhooks.events, [told.event])));
  if (wanting.length) await ctx.db.insert(webhookDeliveries).values(wanting.map((w) => delivery(w.id, ctx.now(), told)));
}
