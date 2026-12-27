import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { emailOutbox } from '../db/schema/outbox';

interface Email {
  to: string;
  subject: string;
  text: string;
  /** Holds a link that lets its reader in, or a private message, so the text is never shown in the email log. */
  sensitive?: boolean;
}

let listener: ((m: Email) => void) | undefined;
/** For local use, where nothing is really sent. */
export const onEmailQueued = (fn: (m: Email) => void) => void (listener = fn);

let sending = false;
export const isSending = () => sending;
/**
 * Says whether this server sends email. Only what is written from then on goes out:
 * without an email account each message is kept for good, so that old ones never surprise anyone.
 */
export async function switchSending(db: Db, on: boolean): Promise<void> {
  sending = on;
  if (!on) await db.update(emailOutbox).set({ status: 'kept', nextAt: null }).where(eq(emailOutbox.status, 'waiting'));
}

export async function queueEmail(where: { db: Db; orgId?: string }, m: Email): Promise<void> {
  await where.db.insert(emailOutbox).values({ ...m, organizationId: where.orgId ?? null, ...(sending ? { status: 'waiting' as const, nextAt: new Date() } : { status: 'kept' as const }) });
  listener?.(m);
}
