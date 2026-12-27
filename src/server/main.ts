import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import { buildApp } from './app';
import { systemClock } from './core/clock';
import { Lease } from './core/lease';
import { report } from './core/logging';
import { onEmailQueued, switchSending } from './core/outbox';
import { databaseOf, readLiveFile, requireSettings, type Settings } from './core/settings';
import { storageFor } from './core/storage';
import { supabaseStorage } from './core/supabase';
import { openDb } from './db/client';
import { backUpDaily } from './modules/backup/service';
import { EmailSender, smtpPost } from './modules/emails/send';
import { sendReminders } from './modules/notifications/reminders';
import { sendExports } from './modules/exports/schedules';
import { startPush } from './modules/push/send';
import { runPlans } from './modules/plans/job';
import { forgetOldDeliveries, WebhookSender } from './modules/integrations/deliver';
import { removeUnusedFiles } from './modules/files/strangers';

/** A wrong setting is said in a few plain lines, without a trace through the code. */
async function settingsOrStop(): Promise<Settings> {
  try {
    readLiveFile();
    const settings = requireSettings();
    if (settings.supabase) await supabaseStorage(settings.supabase).check();
    return settings;
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
const settings = await settingsOrStop();
const { live, dataDir, port, host, baseUrl, trustedProxies, backups } = settings;
const { db, close } = await openDb(databaseOf(settings));

/** Locally the secret is made once and kept; a live server must be given one. */
function sessionSecret(): string {
  if (settings.sessionSecret) return settings.sessionSecret;
  const file = resolve(dataDir, 'secret');
  mkdirSync(dataDir, { recursive: true });
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  return readFileSync(file, 'utf8');
}

// Only a live server writes to real people, whatever else is set on this computer.
const mail = live && settings.mail ? { ...smtpPost(settings.mail), onlyTo: settings.mail.onlyTo } : null;
await switchSending(db, mail !== null);
// Until real email is set up, show each message here so its links can be used.
if (!live) onEmailQueued((m) => console.log(`\nEmail to ${m.to}: ${m.subject}\n${m.text}\n`));

startPush({ db, clock: systemClock, keysFile: resolve(dataDir, 'push-keys.json') });

const storage = storageFor(settings);
const app = await buildApp({ db, clock: systemClock, storage, baseUrl, secret: sessionSecret(), trustedProxies });

const web = resolve('dist/web');
if (process.env.NODE_ENV === 'production' && existsSync(web)) {
  await app.register(fastifyStatic, {
    root: web, wildcard: false, cacheControl: false,
    // Files under assets/ get a new name whenever they change. Everything else is asked for again.
    setHeaders: (reply, path) => void reply.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
  });
  const index = readFileSync(resolve(web, 'index.html'), 'utf8');
  app.get('/*', (req, reply) =>
    req.url.startsWith('/api/') ? reply.callNotFound() : reply.type('text/html').header('cache-control', 'no-cache').send(index),
  );
} else if (live) console.warn('Note: the pages of the app are not built, so only its API answers. Run "npm run build" and set NODE_ENV=production.');

const deps = { db, clock: systemClock, storage, events: app.events, baseUrl };
/** Held by one server at a time, so that nothing is done twice while a new version replaces the old one. */
const lease = new Lease(db, 'background');
await lease.start();

const running = new Set<Promise<void>>();
const timers: NodeJS.Timeout[] = [];
/** One round at a time, however long it takes. A step that fails does not keep the next ones from their turn. */
function every(ms: number, steps: [failed: string, run: () => Promise<unknown>][], atOnce = false) {
  let busy = false;
  const round = async () => {
    if (busy || !lease.held) return;
    busy = true;
    const work = (async () => {
      for (const [failed, run] of steps) if (lease.held) await run().catch((err: unknown) => report(failed, err));
    })();
    running.add(work);
    await work;
    running.delete(work);
    busy = false;
  };
  timers.push(setInterval(() => void round(), ms));
  if (atOnce) void round();
}

const webhooks = new WebhookSender({ db, clock: systemClock });
const stop = async (why: string) => {
  // A second Ctrl+C means now.
  if (stopping) process.exit(1);
  stopping = true;
  if (live) console.log(`Stopping (${why}).`);
  setTimeout(() => process.exit(1), 25_000).unref();
  for (const t of timers) clearInterval(t);
  try {
    // What has begun is finished first. Anything left is found again by the next server.
    await app.close();
    await Promise.race([Promise.all(running), new Promise((r) => setTimeout(r, 10_000))]);
    await lease.stop();
    mail?.close();
    await close();
    process.exit(0);
  } catch (err) {
    report('The app could not stop cleanly.', err);
    process.exit(1);
  }
};
let stopping = false;
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));

await app.listen({ port, host });
// Plans first, so that work they make is reminded of.
every(60_000, [
  ['Maintenance plans could not be looked at.', () => runPlans(deps)],
  ['Reminders could not be sent.', () => sendReminders(deps)],
  ['Scheduled exports could not be sent.', () => sendExports(deps)],
], true);
// Several at once: a receiver that is slow holds up only its own messages.
timers.push(setInterval(() => {
  if (lease.held) void webhooks.run().catch((err: unknown) => report('Webhooks could not be sent.', err));
}, 5000));
if (mail) {
  const sender = new EmailSender({ db, clock: systemClock, ...mail });
  every(5000, [['Emails could not be sent.', () => sender.run()]], true);
}
every(3600_000, [
  ['Unused files could not be removed.', () => removeUnusedFiles(deps)],
  ['Old webhook messages could not be removed.', () => forgetOldDeliveries(deps)],
], true);
if (backups) every(1800_000, [['The daily backup could not be made.', () => backUpDaily(deps, backups)]], true);
console.log(`Server ready on http://localhost:${port}`);
