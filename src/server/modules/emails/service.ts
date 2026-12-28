import { and, count, desc, eq, gt, inArray, ne, or } from 'drizzle-orm';
import type { EmailLogEntry, EmailProblem } from '../../../shared/contracts/people';
import type { Page } from '../../../shared/filters';
import type { Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import type { ListParams } from '../../core/listing';
import { isSending } from '../../core/outbox';
import { requirePermission } from '../../core/permissions';
import { notFound } from '../../core/records';
import { emailOutbox } from '../../db/schema/outbox';

/** What the app wanted to email, newest first. Text holding a private link is left out, as it would let its reader in. */
export async function listEmails(ctx: Ctx, { limit, offset }: ListParams): Promise<Page<EmailLogEntry> & { sending: boolean }> {
  requirePermission(ctx, 'org.manage');
  const where = eq(emailOutbox.organizationId, ctx.orgId);
  const rows = await ctx.db.select().from(emailOutbox).where(where).orderBy(desc(emailOutbox.id)).limit(limit).offset(offset);
  const [all] = await ctx.db.select({ total: count() }).from(emailOutbox).where(where);
  return {
    items: rows.map(({ id, to, subject, text, sensitive, status, attempts, nextAt, error, createdAt, sentAt }) => ({ id: String(id), to, subject, text: sensitive ? null : text, status, attempts, nextAt, error, createdAt, sentAt })),
    total: all!.total,
    sending: isSending(),
  };
}

/** Only what was refused. Messages from before an email account was connected stay where they are. */
export async function sendEmailAgain(ctx: Ctx, id: number): Promise<void> {
  requirePermission(ctx, 'org.manage');
  if (!isSending()) throw new AppError('invalid', 'No email account is connected, so nothing can be sent.');
  const [row] = await ctx.db
    .update(emailOutbox)
    .set({ status: 'waiting', attempts: 0, nextAt: ctx.now(), error: '' })
    .where(and(eq(emailOutbox.organizationId, ctx.orgId), eq(emailOutbox.id, id), inArray(emailOutbox.status, ['failed', 'held'])))
    .returning({ id: emailOutbox.id });
  if (!row) throw notFound();
}

/**
 * Whether emails are failing right now: the last one that was tried did not go out.
 * Emails not tried yet, and those held back on purpose, say nothing either way.
 */
export async function emailProblem(ctx: Ctx): Promise<EmailProblem | null> {
  requirePermission(ctx, 'org.manage');
  const mine = eq(emailOutbox.organizationId, ctx.orgId);
  const tried = or(eq(emailOutbox.status, 'sent'), eq(emailOutbox.status, 'failed'), and(eq(emailOutbox.status, 'waiting'), gt(emailOutbox.attempts, 0)));
  const [last] = await ctx.db.select().from(emailOutbox).where(and(mine, tried)).orderBy(desc(emailOutbox.id)).limit(1);
  if (!last || last.status === 'sent' || !last.error) return null;
  const [stuck] = await ctx.db
    .select({ total: count() })
    .from(emailOutbox)
    .where(and(mine, inArray(emailOutbox.status, ['waiting', 'failed']), ne(emailOutbox.error, ''), gt(emailOutbox.id, (await lastSent(ctx)) ?? 0)));
  return { error: last.error, count: stuck!.total };
}

const lastSent = async (ctx: Ctx) =>
  (await ctx.db.select({ id: emailOutbox.id }).from(emailOutbox).where(and(eq(emailOutbox.organizationId, ctx.orgId), eq(emailOutbox.status, 'sent'))).orderBy(desc(emailOutbox.id)).limit(1))[0]?.id;
