import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { and, eq, gt, inArray } from 'drizzle-orm';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import type { PushMessage } from '../../../shared/contracts/push';
import type { Clock } from '../../core/clock';
import type { Ctx } from '../../core/context';
import type { Db } from '../../db/client';
import { sessions } from '../../db/schema/auth';
import { pushSubscriptions } from '../../db/schema/push';
import { post } from '../integrations/deliver';

type Device = typeof pushSubscriptions.$inferSelect;
interface Keys {
  publicKey: string;
  privateKey: string;
}
interface Sender {
  publicKey: string;
  send(to: Device[], message: PushMessage): void;
}
const AT_ONCE = 10;
/** Enough for a busy moment. Beyond it the notices are still in the app. */
const MOST_WAITING = 2000;
/** A notice that could not be delivered for this long is no longer news. */
const KEPT_SECONDS = 24 * 3600;

/** Only `main.ts` switches it on, so tests and scripts never send anything. */
let sender: Sender | null = null;
export const pushKey = (): string | null => sender?.publicKey ?? null;

/** From the environment, or on this computer made once and kept. A live server without them does not send. */
function keysFrom(file: string): Keys | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env;
  if (publicKey && privateKey) return { publicKey, privateKey };
  if (process.env.DATABASE_URL) return null;
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(generateVAPIDKeys()), { mode: 0o600 });
  }
  return JSON.parse(readFileSync(file, 'utf8')) as Keys;
}

export function startPush({ db, clock, keysFile }: { db: Db; clock: Clock; keysFile: string }): void {
  const keys = keysFrom(keysFile);
  if (!keys) return console.log('Notices are not sent to phones, because VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set.');
  const vapidDetails = { ...keys, subject: process.env.VAPID_SUBJECT || 'mailto:maintenance@example.com' };
  const waiting: { device: Device; text: string }[] = [];
  let busy = 0;

  const deliver = async (device: Device, text: string) => {
    const { endpoint, p256dh, auth } = device;
    const { headers, body } = generateRequestDetails({ endpoint, keys: { p256dh, auth } }, text, { vapidDetails, TTL: KEPT_SECONDS });
    // Through the sender of webhooks, which refuses addresses inside the network.
    const { ok, httpStatus } = await post(endpoint, Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])), body);
    const same = and(eq(pushSubscriptions.id, device.id), eq(pushSubscriptions.endpoint, endpoint));
    // The device has taken it back, for example because the app was removed.
    if (httpStatus === 404 || httpStatus === 410) await db.delete(pushSubscriptions).where(same);
    else if (ok) await db.update(pushSubscriptions).set({ lastUsedAt: clock.now() }).where(same);
    else console.error(`A notice was not taken by ${new URL(endpoint).hostname} (${httpStatus ?? 'no answer'}).`);
  };
  const next = () => {
    while (busy < AT_ONCE && waiting.length) {
      const { device, text } = waiting.shift()!;
      busy++;
      void deliver(device, text)
        // Without the address, which is a secret.
        .catch((err: unknown) => console.error('A notice could not be sent to a phone.', err instanceof Error ? err.message : ''))
        .finally(() => {
          busy--;
          next();
        });
    }
  };
  sender = {
    publicKey: keys.publicKey,
    send: (to, message) => {
      const text = JSON.stringify(message);
      waiting.push(...to.map((device) => ({ device, text })).slice(0, MOST_WAITING - waiting.length));
      next();
    },
  };
}

/** The devices of these people that are still signed in. */
export async function devicesOf(ctx: Ctx, userIds: string[]): Promise<Device[]> {
  if (!sender || !userIds.length) return [];
  const rows = await ctx.db.select({ device: pushSubscriptions }).from(pushSubscriptions).innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId)).where(and(inArray(pushSubscriptions.userId, userIds), gt(sessions.expiresAt, ctx.now())));
  return rows.map((r) => r.device);
}

/** Once the change is saved, and without anybody waiting for it. */
export function pushLater(ctx: Ctx, to: Device[], message: PushMessage): void {
  if (!to.length) return;
  const run = () => sender?.send(to, message);
  if (ctx.afterCommit) ctx.afterCommit.push(run);
  else run();
}
