import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { createWebhook, updateWebhook, Webhook, WebhookDelivery } from '../../../shared/contracts/integration';
import type { Page } from '../../../shared/filters';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { requirePermission } from '../../core/permissions';
import { AppError } from '../../core/errors';
import { invalid, notFound, stale } from '../../core/records';
import { newToken } from '../../core/token';
import { delivery } from '../../core/webhooks';
import { webhookDeliveries, webhooks } from '../../db/schema/integrations';

type Row = typeof webhooks.$inferSelect;
const MOST = 20;
const SHOWN = 100;

const mine = (ctx: Ctx, id?: string) => and(eq(webhooks.organizationId, ctx.orgId), id ? eq(webhooks.id, id) : undefined);

async function present(ctx: Ctx, rows: Row[]): Promise<Webhook[]> {
  const ids = rows.map((r) => r.id);
  const last = ids.length
    ? await ctx.db.selectDistinctOn([webhookDeliveries.webhookId], { webhookId: webhookDeliveries.webhookId, status: webhookDeliveries.status }).from(webhookDeliveries).where(and(inArray(webhookDeliveries.webhookId, ids), ne(webhookDeliveries.status, 'waiting'))).orderBy(webhookDeliveries.webhookId, desc(webhookDeliveries.finishedAt))
    : [];
  return rows.map(({ id, name, url, events, active, secret, version }) => ({ id, name, url, events, active, secret, version, lastStatus: (last.find((l) => l.webhookId === id)?.status as 'sent' | 'failed' | undefined) ?? null }));
}

async function find(ctx: Ctx, id: string): Promise<Row> {
  const [row] = await ctx.db.select().from(webhooks).where(mine(ctx, id));
  if (!row) throw notFound();
  return row;
}

/** On a live server the messages must not travel in the open. */
function requireSafe(ctx: Ctx, url: string | undefined): void {
  if (url && ctx.baseUrl.startsWith('https:') && !url.toLowerCase().startsWith('https:')) throw invalid('url', 'Enter an address that starts with https://.');
}

export async function listWebhooks(ctx: Ctx): Promise<Page<Webhook>> {
  requirePermission(ctx, 'org.manage');
  const rows = await ctx.db.select().from(webhooks).where(mine(ctx)).orderBy(sql`lower(${webhooks.name})`);
  return { items: await present(ctx, rows), total: rows.length };
}

export async function addWebhook(ctx: Ctx, input: z.output<typeof createWebhook>): Promise<Webhook> {
  requirePermission(ctx, 'org.manage');
  requireSafe(ctx, input.url);
  return inTx(ctx, async (tx) => {
    if ((await tx.db.$count(webhooks, mine(tx))) >= MOST) throw new AppError('invalid', `There can be up to ${MOST} webhooks.`);
    const [row] = await tx.db.insert(webhooks).values({ ...input, organizationId: tx.orgId, secret: `whsec_${newToken()}`, createdAt: tx.now() }).returning();
    await recordActivity(tx, { subjectType: 'webhook', subjectId: row!.id, verb: 'created' });
    return (await present(tx, [row!]))[0]!;
  });
}

export async function changeWebhook(ctx: Ctx, id: string, { version, ...patch }: z.output<typeof updateWebhook>): Promise<Webhook> {
  requirePermission(ctx, 'org.manage');
  requireSafe(ctx, patch.url);
  return inTx(ctx, async (tx) => {
    if ((await find(tx, id)).version !== version) throw stale();
    const [row] = await tx.db.update(webhooks).set({ ...patch, version: version + 1 }).where(mine(tx, id)).returning();
    await recordActivity(tx, { subjectType: 'webhook', subjectId: id, verb: 'updated' });
    return (await present(tx, [row!]))[0]!;
  });
}

/** Its log, and what was still to be sent, go with it. */
export async function removeWebhook(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'org.manage');
  await inTx(ctx, async (tx) => {
    await find(tx, id);
    await tx.db.delete(webhooks).where(mine(tx, id));
    await recordActivity(tx, { subjectType: 'webhook', subjectId: id, verb: 'deleted' });
  });
}

const shown = ({ webhookId: _, ...d }: typeof webhookDeliveries.$inferSelect): WebhookDelivery => ({ ...d, nextAt: d.status === 'waiting' ? d.nextAt : null });

export async function listDeliveries(ctx: Ctx, id: string): Promise<Page<WebhookDelivery>> {
  requirePermission(ctx, 'org.manage');
  await find(ctx, id);
  const all = eq(webhookDeliveries.webhookId, id);
  const rows = await ctx.db.select().from(webhookDeliveries).where(all).orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id)).limit(SHOWN);
  return { items: rows.map(shown), total: await ctx.db.$count(webhookDeliveries, all) };
}

export async function sendTest(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx, 'org.manage');
  if (!(await find(ctx, id)).active) throw new AppError('invalid', 'This webhook is paused. Switch it on first.');
  await ctx.db.insert(webhookDeliveries).values(delivery(id, ctx.now(), { event: 'test', subject: null }));
}

/** The same message once more, with all its attempts. */
export async function sendAgain(ctx: Ctx, id: string, deliveryId: string): Promise<void> {
  requirePermission(ctx, 'org.manage');
  if (!(await find(ctx, id)).active) throw new AppError('invalid', 'This webhook is paused. Switch it on first.');
  const [row] = await ctx.db
    .update(webhookDeliveries)
    .set({ status: 'waiting', attempts: 0, nextAt: ctx.now(), httpStatus: null, error: '', finishedAt: null })
    .where(and(eq(webhookDeliveries.webhookId, id), eq(webhookDeliveries.id, deliveryId)))
    .returning({ id: webhookDeliveries.id });
  if (!row) throw notFound();
}
