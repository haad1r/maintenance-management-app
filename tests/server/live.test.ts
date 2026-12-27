import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { renderEmail } from '../../src/server/core/emailLook';
import { Lease } from '../../src/server/core/lease';
import { describe as describeError, loggedPath } from '../../src/server/core/logging';
import { queueEmail, switchSending } from '../../src/server/core/outbox';
import { readSettings } from '../../src/server/core/settings';
import { diskStorage } from '../../src/server/core/storage';
import { supabaseStorage } from '../../src/server/core/supabase';
import { layouts, openDb } from '../../src/server/db/client';
import { holdFolder } from '../../src/server/db/folder';
import { sessions, users } from '../../src/server/db/schema/auth';
import { files } from '../../src/server/db/schema/files';
import { jobLeases } from '../../src/server/db/schema/jobs';
import { organizations } from '../../src/server/db/schema/org';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { webhooks } from '../../src/server/db/schema/integrations';
import { workorders } from '../../src/server/db/schema/workorders';
import { backUpDaily, copyDatabase, makeBackup, restoreBackup } from '../../src/server/modules/backup/service';
import { layoutOf } from '../../src/server/modules/backup/tables';
import { EmailSender, mayWriteTo, type Message } from '../../src/server/modules/emails/send';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let dir: string;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'Harbor');
});
afterAll(() => t.close());
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hic-live-'));
  await t.db.delete(emailOutbox);
});
afterEach(async () => {
  await switchSending(t.db, false);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const rows = () => t.db.select().from(emailOutbox).orderBy(emailOutbox.id);
const mail = (to: string, more = {}) => queueEmail({ db: t.db, orgId: a.orgId }, { to, subject: 'Hello', text: 'Some words.', ...more });
const due = () => t.db.update(emailOutbox).set({ nextAt: t.clock.now() }).where(eq(emailOutbox.status, 'waiting'));
function sender(answer: (m: Message) => Promise<void> = async () => {}, onlyTo: string[] = []) {
  const sent: Message[] = [];
  return { sent, sender: new EmailSender({ db: t.db, clock: t.clock, onlyTo, post: async (m) => (await answer(m), void sent.push(m)) }) };
}

test('what was written before an email account was connected is never sent', async () => {
  await mail('old@harbor.org');
  await switchSending(t.db, true);
  await mail('new@harbor.org');
  await due();
  const s = sender();
  await s.sender.run();
  expect(s.sent.map((m) => m.to)).toEqual(['new@harbor.org']);
  expect((await rows()).map((r) => r.status)).toEqual(['kept', 'sent']);
  await s.sender.run();
  expect(s.sent).toHaveLength(1);
});

test('disconnecting the account keeps what still waited', async () => {
  await switchSending(t.db, true);
  await mail('new@harbor.org');
  await switchSending(t.db, false);
  await switchSending(t.db, true);
  const s = sender();
  await s.sender.run();
  expect(s.sent).toEqual([]);
  expect((await rows())[0]!.status).toBe('kept');
});

test('a failed email is tried again later, and is given up in the end', async () => {
  await switchSending(t.db, true);
  await mail('slow@harbor.org');
  await due();
  const s = sender(async () => { throw Object.assign(new Error('busy'), { responseCode: 451, response: '451 Later' }); });
  await s.sender.run();
  expect((await rows())[0]).toMatchObject({ status: 'waiting', attempts: 1, error: '451 Later' });
  await s.sender.run();
  expect((await rows())[0]!.attempts).toBe(1);
  for (let i = 0; i < 5; i++) {
    t.clock.advance(9 * 3600_000);
    await s.sender.run();
  }
  expect((await rows())[0]).toMatchObject({ status: 'failed', attempts: 6, nextAt: null });
  // An address that does not exist is not tried again.
  await mail('gone@harbor.org');
  await due();
  await sender(async () => { throw Object.assign(new Error('no'), { responseCode: 550, response: '550 No such user' }); }).sender.run();
  expect((await rows())[1]).toMatchObject({ status: 'failed', attempts: 1 });
});

test('invented addresses, and those not on the list, are held back', async () => {
  expect(mayWriteTo('sam@example.com', [])).toBe(false);
  expect(mayWriteTo('Pat@Harbor.org', ['harbor.org'])).toBe(true);
  expect(mayWriteTo('pat@notharbor.org', ['harbor.org'])).toBe(false);
  expect(mayWriteTo('lee@harbor.org', ['pat@harbor.org'])).toBe(false);
  await switchSending(t.db, true);
  await mail('lee@elsewhere.org');
  await due();
  const s = sender(undefined, ['harbor.org']);
  await s.sender.run();
  expect(s.sent).toEqual([]);
  expect((await rows())[0]).toMatchObject({ status: 'held', attempts: 0 });
});

test('administrators see the log without private links, and can send again what failed', async () => {
  await switchSending(t.db, true);
  await mail('pat@harbor.org', { text: 'https://x/reset/secret', sensitive: true });
  await t.db.update(emailOutbox).set({ status: 'failed', attempts: 6, nextAt: null, error: 'No.' });
  const [row] = (await a.get('/emails')).body.items;
  expect(row).toMatchObject({ to: 'pat@harbor.org', text: null, status: 'failed', error: 'No.' });
  const other = await makeOrg(t, 'Other');
  expect((await other.get('/emails')).body.items).toEqual([]);
  expect((await other.post(`/emails/${row.id}/again`)).status).toBe(404);
  const member = await addMember(t, a.orgId, 'full_user');
  expect((await member.get('/emails')).status).toBe(403);
  expect((await a.post(`/emails/${row.id}/again`)).status).toBe(200);
  expect((await rows())[0]).toMatchObject({ status: 'waiting', attempts: 0 });
  await switchSending(t.db, false);
  expect((await a.post(`/emails/${row.id}/again`)).status).toBe(422);
});

test('an email looks like the organization, and cannot carry code', () => {
  const { html, text } = renderEmail({ organization: { name: 'A <b>', colour: '#157c4d', emailFooter: 'Call <us>' }, subject: 'S', text: 'See https://x.org/a?b=1&c=2.\n\n<script>1</script>' });
  expect(html).toContain('#157c4d');
  expect(html).toContain('href="https://x.org/a?b=1&#38;c=2"');
  expect(html).not.toMatch(/<script|<b>|<us>/);
  expect(text).toMatch(/Call <us>$/);
  expect(renderEmail({ organization: null, subject: 'S', text: 'Hi' }).text).toBe('Hi');
});

test('colour, footer and time without use are kept, and only allowed values', async () => {
  const save = async (patch: object) => a.patch('/org', { version: (await a.get('/org')).body.version, ...patch });
  expect((await save({ colour: '#157C4D', emailFooter: 'Bye' })).body).toMatchObject({ colour: '#157c4d', emailFooter: 'Bye', idleMinutes: null });
  expect((await save({ colour: '#ffff00' })).status).toBe(422);
  expect((await save({ colour: 'red;}' })).status).toBe(422);
  expect((await save({ idleMinutes: 1 })).status).toBe(422);
  expect((await save({ colour: null })).body.colour).toBe(null);
});

test('someone who has gone away has to sign in again, and fetching by itself does not count as being there', async () => {
  const org = await makeOrg(t, 'Idle');
  await org.patch('/org', { version: (await org.get('/org')).body.version, idleMinutes: 15 });
  const visit = (active: boolean) => org.send('GET', '/me', undefined, active ? { 'x-hic-active': '1' } : {});
  expect((await visit(true)).status).toBe(200);
  t.clock.advance(10 * 60_000);
  expect((await visit(true)).status).toBe(200);
  t.clock.advance(10 * 60_000);
  expect((await visit(false)).status).toBe(200);
  t.clock.advance(10 * 60_000);
  expect((await visit(false)).status).toBe(401);
  expect(await t.db.$count(sessions, eq(sessions.userId, org.userId))).toBe(0);
  // Others are not affected.
  expect((await a.get('/me')).status).toBe(200);
});

test('every answer says how a browser may treat it', async () => {
  const { headers } = await a.get('/me');
  expect(headers['content-security-policy']).toContain("script-src 'self'");
  expect(headers).toMatchObject({ 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' });
  expect((await t.app.inject('/api/health')).json()).toEqual({ ok: true, database: true });
});

test('nothing private is written to the log of the server', () => {
  for (const path of ['public/portals', 'public/shares', 'public/quotes', 'public/invites', 'reset-password']) expect(loggedPath(`/api/v1/${path}/s3cret?x=1`)).not.toMatch(/s3cret|x=1/);
  const failed = Object.assign(new Error('Failed query: select $1 params: pat@harbor.org'), { query: 'select $1' });
  expect(JSON.stringify(describeError(failed))).not.toContain('pat@harbor.org');
});

test('settings that are missing or unsafe are named', () => {
  const live = { DATABASE_URL: 'postgresql://u:p@db.example.org:5432/x', BASE_URL: 'https://m.example.org', SESSION_SECRET: 'x'.repeat(40), TRUSTED_PROXIES: 'uniquelocal' };
  expect(readSettings({}).problems).toEqual([]);
  expect(readSettings(live).problems).toEqual([]);
  const problem = (env: Record<string, string>) => readSettings({ ...live, ...env }).problems.join(' ');
  expect(problem({ BASE_URL: 'http://m.example.org' })).toContain('https://');
  expect(problem({ SESSION_SECRET: 'short' })).toContain('too short');
  expect(problem({ DATABASE_URL: 'postgresql://u:p@db.example.org:6543/x' })).toContain('6543');
  expect(problem({ SMTP_HOST: 'smtp.example.org' })).toContain('EMAIL_FROM and SMTP_USER and SMTP_PASSWORD');
});

test('one server at a time works by itself', async () => {
  const [one, two] = [new Lease(t.db, 'x'), new Lease(t.db, 'x')];
  await one.start();
  await two.start();
  expect([one.held, two.held]).toEqual([true, false]);
  await two.stop();
  await one.stop();
  expect(await t.db.$count(jobLeases)).toBe(0);
  await two.start();
  expect(two.held).toBe(true);
  await two.stop();
});

test('a database folder belongs to one program', () => {
  const folder = join(dir, 'db');
  const letGo = holdFolder(folder);
  letGo();
  // Process 1 of Windows never exists; this one stands for a program that was stopped in the middle.
  writeFileSync(`${folder}.lock`, '999999999');
  holdFolder(folder)();
  writeFileSync(`${folder}.lock`, String(process.ppid));
  expect(() => holdFolder(folder)).toThrow('in use by the app');
});

/** Work with a picture, a webhook, and an email that waits. */
async function fill() {
  const storage = diskStorage(join(dir, 'files'));
  const org = await makeOrg(t, 'Kept');
  const wo = (await org.post('/workorders', { title: 'Fix “the” tap\n☪' })).body;
  const [file] = await t.db.insert(files).values({ id: crypto.randomUUID(), organizationId: org.orgId, name: 'a.png', type: 'image/png', size: 3, hasThumbnail: false, uploadedBy: org.userId, createdAt: t.clock.now() }).returning();
  await storage.put(file!.id, Buffer.from([1, 10, 255]), 'image/png');
  await org.post('/webhooks', { url: 'https://hooks.example.com/x', name: 'Hook', events: ['workorder.created'], active: true });
  await switchSending(t.db, true);
  await mail('waits@harbor.org');
  return { storage, org, wo, file: file! };
}

test('a backup can be put into an empty database, whole', { timeout: 120_000 }, async () => {
  const { storage, wo, file } = await fill();
  const made = await makeBackup({ db: t.db, storage, clock: t.clock }, join(dir, 'backups'));
  expect(made).toMatchObject({ files: 1 });
  const back = diskStorage(join(dir, 'back'));
  const dataDir = join(dir, 'restored');
  expect(await restoreBackup(made.path, { dataDir }, back)).toMatchObject({ rows: made.rows, files: 1 });
  expect([...readFileSync(join(dir, 'back', file.id))]).toEqual([1, 10, 255]);
  const { db, close } = await openDb({ dataDir });
  try {
    for (const table of [users, organizations, workorders]) expect(await db.$count(table)).toBe(await t.db.$count(table));
    expect((await db.select().from(workorders).where(eq(workorders.id, wo.id)))[0]).toEqual((await t.db.select().from(workorders).where(eq(workorders.id, wo.id)))[0]);
    // Nobody is signed in there, and it tells nobody anything.
    expect(await db.$count(sessions)).toBe(0);
    expect(await db.$count(webhooks, eq(webhooks.active, true))).toBe(0);
    expect((await db.select().from(emailOutbox)).map((e) => e.status)).toEqual(['kept']);
    // New numbers go on after the old ones.
    const [next] = await db.insert(emailOutbox).values({ to: 'x', subject: 'x', text: 'x' }).returning();
    expect(next!.id).toBeGreaterThan((await rows()).at(-1)!.id);
  } finally {
    await close();
  }
  await expect(restoreBackup(made.path, { dataDir }, back)).rejects.toThrow('is not empty');
});

test('a damaged backup changes nothing', { timeout: 60_000 }, async () => {
  const { storage } = await fill();
  const { path } = await makeBackup({ db: t.db, storage, clock: t.clock }, dir);
  const whole = readFileSync(path);
  writeFileSync(path, whole.subarray(0, whole.length - 200));
  const dataDir = join(dir, 'restored');
  await expect(restoreBackup(path, { dataDir }, storage)).rejects.toThrow('This backup cannot be used');
  const { db, close } = await openDb({ dataDir });
  expect(await db.$count(users)).toBe(0);
  await close();
  writeFileSync(path, 'something else');
  await expect(restoreBackup(path, { dataDir: join(dir, 'other') }, storage)).rejects.toThrow('This backup cannot be used');
});

test('one backup is made each day, and the oldest go', async () => {
  const deps = { db: t.db, storage: diskStorage(dir), clock: { now: () => new Date(now) } };
  let now = Date.now();
  const folder = join(dir, 'daily');
  for (let day = 0; day < 4; day++) {
    await backUpDaily(deps, { dir: folder, keep: 2 });
    await backUpDaily(deps, { dir: folder, keep: 2 });
    now += 25 * 3600_000;
  }
  writeFileSync(join(folder, 'mine.txt'), '');
  expect(readdirSync(folder)).toHaveLength(3);
});

test('everything moves to another empty database, once', { timeout: 60_000 }, async () => {
  const { db, close } = await openDb({});
  try {
    await copyDatabase(t.db, db);
    expect(await db.$count(users)).toBe(await t.db.$count(users));
    expect(await db.$count(sessions)).toBe(0);
    await expect(copyDatabase(t.db, db)).rejects.toThrow('not empty');
  } finally {
    await close();
  }
});

test('the internet sees nothing of the tables of a hosted database', async () => {
  // The switch itself is only used on a hosted database; here it is only made sure that the app would still work with it.
  const found = await t.db.execute(sql`select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and pg_get_userbyid(c.relowner) <> current_user`);
  expect((found as unknown as { rows: { n: number }[] }).rows[0]!.n).toBe(0);
});

test('files are kept in a private bucket', async () => {
  const kept = new Map<string, Buffer>();
  let open = false;
  let failures = 1;
  const server: Server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p as Buffer);
    const body = Buffer.concat(parts);
    const name = req.url!.split('/').pop()!;
    const answer = (status: number, data: unknown = {}) => res.writeHead(status).end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    if (req.headers.authorization !== 'Bearer k') return answer(403);
    if (req.url!.includes('/bucket/')) return answer(200, { public: open });
    if (req.method === 'POST') {
      if (failures-- > 0) return answer(503);
      kept.set(name, body);
      return answer(200);
    }
    if (req.method === 'DELETE') {
      for (const key of (JSON.parse(body.toString()) as { prefixes: string[] }).prefixes) kept.delete(key);
      return answer(200, []);
    }
    const data = kept.get(name);
    return data ? answer(200, data) : answer(400, { error: 'not_found', message: 'Object not found' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const s = supabaseStorage({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key: 'k', bucket: 'b' });
    await s.check();
    await s.put('one', Buffer.from('abc'), 'text/plain');
    expect((await (await s.read('one')).toArray()).join('')).toBe('abc');
    await s.delete('one');
    await expect(s.read('one')).rejects.toMatchObject({ code: 'not_found' });
    await expect(s.read('../x')).rejects.toThrow('Bad storage key');
    open = true;
    await expect(s.check()).rejects.toThrow('is public');
  } finally {
    server.close();
  }
});

test('a backup that cannot be written says so', { timeout: 10_000 }, async () => {
  const clock = { now: () => new Date('2026-12-20T10:00:00Z') };
  // Something else is already there under the name it needs.
  mkdirSync(join(dir, 'hic-2026-12-20T100000Z.hicbackup.part'));
  await expect(makeBackup({ db: t.db, storage: diskStorage(dir), clock }, dir)).rejects.toThrow();
});

test('what was left of an interrupted backup is cleared away', async () => {
  writeFileSync(join(dir, 'hic-2026-12-01T100000Z.hicbackup.part'), 'half');
  await backUpDaily({ db: t.db, storage: diskStorage(join(dir, 'files')), clock: { now: () => new Date() } }, { dir, keep: 2 });
  expect(readdirSync(dir).filter((n) => n.endsWith('.part'))).toEqual([]);
});

test('a database can be looked at without preparing or changing it', { timeout: 240_000 }, async () => {
  const newest = layouts().at(-1);
  for (const older of [layouts().at(-2)!, layouts().at(-6)!]) await lookAndRestore(older, newest!);
});
async function lookAndRestore(older: number, newest: number) {
  const dataDir = join(dir, `older-${older}`);
  await (await openDb({ dataDir, until: older })).close();
  const asItIs = await openDb({ dataDir, asItIs: true });
  expect(await layoutOf(asItIs.db)).toBe(older);
  const { path } = await makeBackup({ db: asItIs.db, storage: diskStorage(dir), clock: t.clock }, dir);
  expect(await layoutOf(asItIs.db)).toBe(older);
  await asItIs.close();
  // Put back by the newer app, it is brought up to date.
  const back = join(dir, `back-${older}`);
  await restoreBackup(path, { dataDir: back }, diskStorage(dir));
  const opened = await openDb({ dataDir: back, asItIs: true });
  expect(await layoutOf(opened.db)).toBe(newest);
  await opened.close();
  const empty = await openDb({ asItIs: true });
  await expect(layoutOf(empty.db)).rejects.toThrow('This database is empty');
  await empty.close();
}

test('keys for notices that were cut off are noticed', () => {
  const keys = { VAPID_PUBLIC_KEY: 'B'.repeat(87), VAPID_PRIVATE_KEY: 'a'.repeat(43) };
  expect(readSettings(keys).problems).toEqual([]);
  expect(readSettings({ ...keys, VAPID_PRIVATE_KEY: 'a'.repeat(30) }).problems).toHaveLength(1);
  expect(readSettings({ VAPID_PUBLIC_KEY: keys.VAPID_PUBLIC_KEY }).problems).toHaveLength(1);
  expect(readSettings({ ...keys, VAPID_SUBJECT: 'me@harbor.org' }).problems).toHaveLength(1);
});

test('an email shows the emblem only when given its address', () => {
  const org = { name: 'Harbor Islamic Center' };
  expect(renderEmail({ organization: org, subject: 'Hi', text: 'Hello', logo: 'https://example.org/brand/email-logo.png' }).html).toContain('<img src="https://example.org/brand/email-logo.png"');
  expect(renderEmail({ organization: org, subject: 'Hi', text: 'Hello' }).html).not.toContain('<img');
});
