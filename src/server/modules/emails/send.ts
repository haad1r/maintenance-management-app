import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { createTransport } from 'nodemailer';
import { BRAND_PICTURES } from '../../../shared/brand';
import { renderEmail } from '../../core/emailLook';
import type { MailSettings } from '../../core/settings';
import type { Clock } from '../../core/clock';
import type { Db } from '../../db/client';
import { organizations } from '../../db/schema/org';
import { emailOutbox } from '../../db/schema/outbox';

const MINUTE = 60_000;
/** How long after each failed attempt the next one follows. After the last it is given up. */
const AGAIN = [1, 5, 30, 120, 480].map((m) => m * MINUTE);
/** Longer than an attempt can take. If this server stops half way, another one may try after this. */
const TAKEN_FOR = 5 * MINUTE;
const AT_ONCE = 5;

type Row = typeof emailOutbox.$inferSelect;
export interface Message {
  /** The same for each attempt, so that a mailbox can recognize a message that arrives twice. */
  id: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}
export type Post = (m: Message) => Promise<void>;

const connect = ({ host, port, user, password }: MailSettings, pool: boolean) =>
  createTransport({
    host, port,
    // Port 465 is encrypted from the first byte; on the others the server has to switch to it before the password is sent.
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass: password },
    ...(pool ? { pool: true as const, maxConnections: 2 } : {}),
    connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000,
    disableFileAccess: true, disableUrlAccess: true,
  } as Parameters<typeof createTransport>[0]);

/** Signs in to the mail server, and sends nothing. */
export async function smtpCheck(settings: MailSettings): Promise<void> {
  const transport = connect(settings, false);
  try {
    await transport.verify();
  } catch (err) {
    throw new Error(`Email: ${reasonOf(err).error}`);
  } finally {
    transport.close();
  }
}

/** Writes to a mail server. Text is never taken as the name of a file or an address to fetch. */
export function smtpPost(settings: MailSettings): { post: Post; close(): void } {
  const { from } = settings;
  const transport = connect(settings, true);
  const domain = /@([^@>\s]+)>?$/.exec(from)?.[1] ?? 'localhost';
  return {
    post: async ({ id, to, ...m }) => {
      await transport.sendMail({ ...m, from, to: { name: '', address: to }, messageId: `<${id}@${domain}>`, headers: { 'Auto-Submitted': 'auto-generated' } });
    },
    close: () => transport.close(),
  };
}

/** Addresses for examples, which belong to nobody. The sample people have them. */
const INVENTED = /[@.](example(\.(com|org|net))?|test|invalid|localhost)$/;
/** `onlyTo` holds whole addresses and domains. Empty means everyone. */
export function mayWriteTo(to: string, onlyTo: string[]): boolean {
  const address = to.trim().toLowerCase();
  return !INVENTED.test(address) && (!onlyTo.length || onlyTo.some((o) => (o.includes('@') ? address === o : address.endsWith(`@${o}`))));
}

/** What went wrong, without the password or the message. `final` when trying again cannot help. */
function reasonOf(err: unknown): { error: string; final: boolean } {
  const { code, responseCode, response, message } = (err ?? {}) as { code?: string; responseCode?: number; response?: string; message?: string };
  if (code === 'EAUTH') return { error: 'The email account refused the sign-in. Check SMTP_USER and SMTP_PASSWORD.', final: false };
  if (code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'EDNS') return { error: `The email server could not be reached (${code}).`, final: false };
  return { error: (response ?? message ?? 'It could not be sent.').slice(0, 300), final: !!responseCode && responseCode >= 500 && responseCode < 600 };
}

/** Sends what is waiting in the outbox. Several servers may do this at once. */
export class EmailSender {
  private busy = false;
  constructor(private deps: { db: Db; clock: Clock; post: Post; onlyTo: string[] }) {}

  async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (;;) {
        const mine = await this.take();
        await Promise.all(mine.map((m) => this.sendOne(m)));
        if (mine.length < AT_ONCE) return;
      }
    } finally {
      this.busy = false;
    }
  }

  /** Counts the attempt before it is made, so that a message that stops the server is not tried for ever. */
  private async take(): Promise<Row[]> {
    const { db, clock } = this.deps;
    const now = clock.now();
    return db.transaction(async (tx) => {
      const due = await tx
        .select({ id: emailOutbox.id })
        .from(emailOutbox)
        .where(and(eq(emailOutbox.status, 'waiting'), lte(emailOutbox.nextAt, now)))
        .orderBy(asc(emailOutbox.nextAt), asc(emailOutbox.id))
        .limit(AT_ONCE)
        .for('update', { skipLocked: true });
      if (!due.length) return [];
      return tx.update(emailOutbox).set({ attempts: sql`${emailOutbox.attempts} + 1`, nextAt: new Date(now.getTime() + TAKEN_FOR) }).where(inArray(emailOutbox.id, due.map((d) => d.id))).returning();
    });
  }

  private async sendOne(row: Row): Promise<void> {
    const { db, clock, post, onlyTo } = this.deps;
    // Only while this attempt is still the latest one.
    const finish = (set: Partial<Row>) => db.update(emailOutbox).set(set).where(and(eq(emailOutbox.id, row.id), eq(emailOutbox.status, 'waiting'), eq(emailOutbox.attempts, row.attempts)));
    if (!mayWriteTo(row.to, onlyTo)) {
      await finish({ status: 'held', nextAt: null, attempts: row.attempts - 1, error: 'This address may not be written to yet.' });
      return;
    }
    if (row.attempts > AGAIN.length + 1) {
      await finish({ status: 'failed', nextAt: null, error: row.error || 'The server stopped each time this was sent.' });
      return;
    }
    try {
      const [organization] = row.organizationId ? await db.select().from(organizations).where(eq(organizations.id, row.organizationId)) : [];
      await post({ id: `email-${row.id}-${row.createdAt.getTime()}`, to: row.to, subject: row.subject.replace(/[\r\n]+/g, ' '), ...renderEmail({ organization: organization ?? null, subject: row.subject, text: row.text, logo: emailLogo() }) });
    } catch (err) {
      const { error, final } = reasonOf(err);
      const wait = final ? undefined : AGAIN[row.attempts - 1];
      await finish(wait ? { error, nextAt: new Date(clock.now().getTime() + wait) } : { error, status: 'failed', nextAt: null });
      return;
    }
    await finish({ status: 'sent', sentAt: clock.now(), nextAt: null, error: '' });
  }
}

/** The center's emblem, only when the site has a real address: mail programs cannot fetch pictures from this computer. */
function emailLogo(): string | null {
  const base = process.env.BASE_URL?.replace(/\/+$/, '');
  return base?.startsWith('https://') ? base + BRAND_PICTURES.email : null;
}
