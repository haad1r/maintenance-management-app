import { createHmac } from 'node:crypto';
import { lookup as resolveName, type LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { and, asc, eq, lt, lte } from 'drizzle-orm';
import type { Clock } from '../../core/clock';
import type { Db } from '../../db/client';
import { webhookDeliveries, webhooks } from '../../db/schema/integrations';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How long after each failed attempt the next one follows. After the last it is given up. */
const AGAIN = [1, 5, 30, 120, 720].map((m) => m * MINUTE);
const KEPT = 30 * DAY;
const AT_ONCE = 10;

const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');
// Of the newer addresses only those given out on the internet are used, without the ranges that lead on to an older address.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) inside.addSubnet(net, bits, 'ipv6');
const internet = new BlockList();
internet.addSubnet('2000::', 3, 'ipv6');

/** False for this computer, the network it is in, and everything else that is not on the internet. */
export function isPublic(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !inside.check(address, 'ipv4');
  return kind === 6 && internet.check(address, 'ipv6') && !inside.check(address, 'ipv6');
}

export interface Outcome {
  ok: boolean;
  httpStatus: number | null;
  error: string;
}
const INSIDE = 'This address is inside a private network.';

/** Sends one message. The address is checked as it is connected to, so a name cannot lead elsewhere between checking and connecting. */
export function post(url: string, headers: Record<string, string>, body: string | Buffer, { timeoutMs = 10_000, allowed = isPublic }: { timeoutMs?: number; allowed?: (address: string) => boolean } = {}): Promise<Outcome> {
  return new Promise((resolve) => {
    const failed = (error: string) => resolve({ ok: false, httpStatus: null, error });
    const target = new URL(url);
    const host = target.hostname.replace(/^\[|\]$/g, '');
    // A name is looked up below; an address never is.
    if (isIP(host) && !allowed(host)) return failed(INSIDE);
    const lookup: LookupFunction = (name, options, done) =>
      resolveName(name, { ...options, all: true }, (err, found: LookupAddress[]) => {
        if (err) return done(err, '', 0);
        if (!found.length || found.some((f) => !allowed(f.address))) return done(new Error(INSIDE), '', 0);
        if (options.all) return done(null, found);
        done(null, found[0]!.address, found[0]!.family);
      });
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(target, { method: 'POST', agent: false, lookup, headers: { 'content-type': 'application/json', 'user-agent': 'hic-maintenance-webhook', 'content-length': Buffer.byteLength(body), ...headers } });
    // For the whole of it, however slowly an answer trickles in.
    const timer = setTimeout(() => req.destroy(new Error(`No answer within ${timeoutMs / 1000} seconds.`)), timeoutMs);
    req.on('response', (res) => {
      clearTimeout(timer);
      const status = res.statusCode ?? 0;
      // What it says is not wanted.
      res.on('error', () => {});
      res.destroy();
      const error = status >= 200 && status < 300 ? '' : status >= 300 && status < 400 ? `It answered ${status} and pointed to another address. Enter that address instead.` : `It answered ${status}.`;
      resolve({ ok: !error, httpStatus: status, error });
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      const known: Record<string, string> = { ENOTFOUND: 'There is no such address.', ECONNREFUSED: 'The connection was refused.' };
      failed(known[err.code ?? ''] ?? err.message.slice(0, 300));
    });
    req.end(body);
  });
}

export const signature = (secret: string, seconds: number, body: string) => `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')}`;

type Sending = { webhook: typeof webhooks.$inferSelect; message: typeof webhookDeliveries.$inferSelect };

/** Sends what is waiting. A receiver that is slow to answer holds up only its own messages. */
export class WebhookSender {
  private busy = new Map<string, Promise<void>>();
  constructor(private deps: { db: Db; clock: Clock; send?: (url: string, headers: Record<string, string>, body: string) => Promise<Outcome> }) {}

  /** Starts on whatever is due. Resolves once those messages are done with. */
  async run(): Promise<void> {
    const { db, clock } = this.deps;
    const due = and(eq(webhookDeliveries.status, 'waiting'), lte(webhookDeliveries.nextAt, clock.now()), eq(webhooks.active, true));
    const waiting = await db.selectDistinct({ id: webhooks.id }).from(webhooks).innerJoin(webhookDeliveries, eq(webhookDeliveries.webhookId, webhooks.id)).where(due);
    for (const { id } of waiting) {
      if (this.busy.has(id)) continue;
      const work = this.sendTo(id).finally(() => this.busy.delete(id));
      this.busy.set(id, work);
    }
    await Promise.all(this.busy.values());
  }

  private async sendTo(id: string): Promise<void> {
    const { db, clock } = this.deps;
    const list = await db
      .select({ webhook: webhooks, message: webhookDeliveries })
      .from(webhookDeliveries)
      .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
      .where(and(eq(webhooks.id, id), eq(webhooks.active, true), eq(webhookDeliveries.status, 'waiting'), lte(webhookDeliveries.nextAt, clock.now())))
      .orderBy(asc(webhookDeliveries.createdAt))
      .limit(AT_ONCE);
    await Promise.all(list.map((s) => this.sendOne(s)));
  }

  private async sendOne({ webhook, message }: Sending): Promise<void> {
    const { db, clock, send = post } = this.deps;
    const seconds = Math.floor(clock.now().getTime() / 1000);
    const outcome = await send(webhook.url, { 'x-hic-event': message.event, 'x-hic-signature': signature(webhook.secret, seconds, message.body) }, message.body);
    const now = clock.now();
    const attempts = message.attempts + 1;
    const wait = AGAIN[attempts - 1];
    const result = outcome.ok ? { status: 'sent' as const, nextAt: null, finishedAt: now } : wait ? { nextAt: new Date(now.getTime() + wait) } : { status: 'failed' as const, nextAt: null, finishedAt: now };
    await db.update(webhookDeliveries).set({ ...result, attempts, httpStatus: outcome.httpStatus, error: outcome.error }).where(eq(webhookDeliveries.id, message.id));
  }
}

export async function forgetOldDeliveries({ db, clock }: { db: Db; clock: Clock }): Promise<void> {
  await db.delete(webhookDeliveries).where(lt(webhookDeliveries.createdAt, new Date(clock.now().getTime() - KEPT)));
}
