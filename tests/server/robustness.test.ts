import type { AddressInfo } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { inTx } from '../../src/server/core/context';
import { AppError, databaseError } from '../../src/server/core/errors';
import type { Published } from '../../src/server/core/events';
import { sessions, users } from '../../src/server/db/schema/auth';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { addMember, makeOrg, ORIGIN, PASSWORD, testApp, Client, type TestApp } from '../helpers/app';
import { ctxFor } from '../helpers/ctx';

let t: TestApp;
let a: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
});
afterAll(() => t?.close());

const filter = (field: string, op: string, values?: string[]) => `filter=${encodeURIComponent(JSON.stringify([{ field, op, values }]))}`;
const names = async (url: string) => (await a.get(url)).body.items.map((i: any) => i.name ?? i.title);

test('many wrong passwords sent at the same moment are still limited', async () => {
  const stranger = new Client(t.app);
  const all = await Promise.all(Array.from({ length: 20 }, () => stranger.post('/api/auth/sign-in/email', { email: a.email, password: 'not the password' })));
  expect(all.filter((r) => r.status === 429)).toHaveLength(15);
  t.clock.advance(61_000);
});

test('signing in correctly many times is never limited', async () => {
  for (let i = 0; i < 8; i++) expect((await new Client(t.app).signIn(a.email)).status).toBe(200);
});

test('forwarded addresses count only when a proxy is expected', async () => {
  const attempts = async (app: TestApp) => {
    let refused = 0;
    for (let i = 0; i < 61; i++) {
      const res = await app.app.inject({
        method: 'POST',
        url: '/api/auth/request-password-reset',
        headers: { origin: ORIGIN, 'x-forwarded-for': `10.0.0.${i}` },
        payload: { email: `p${i}@example.com` },
      });
      if (res.statusCode === 429) refused++;
    }
    return refused;
  };
  expect(await attempts(t)).toBe(1);
  const behindProxy = await testApp({ trustedProxies: 'loopback' });
  expect(await attempts(behindProxy)).toBe(0);
  await behindProxy.close();
  t.clock.advance(61_000);
});

test('someone who uses the app stays signed in: the renewed cookie reaches the browser', async () => {
  const p = await addMember(t, a.orgId);
  const in5Days = new Date(Date.now() + 5 * 86_400_000);
  await t.db.update(sessions).set({ expiresAt: in5Days }).where(eq(sessions.userId, p.userId));
  const res = await p.get('/me');
  expect(String(res.headers['set-cookie'])).toContain('session_token');
  const [row] = await t.db.select().from(sessions).where(eq(sessions.userId, p.userId));
  expect(row!.expiresAt.getTime()).toBeGreaterThan(in5Days.getTime());
});

test('a change right after a live connection is closed does no harm', async () => {
  const p = await addMember(t, a.orgId);
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = t.app.server.address() as AddressInfo;
  const errors: unknown[] = [];
  const note = (e: unknown) => errors.push(e);
  process.on('uncaughtException', note);
  await fetch(`http://127.0.0.1:${port}/api/v1/events`, { headers: { cookie: [...p.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
  t.app.events.disconnect(a.orgId, p.userId);
  t.app.events.emit(a.orgId, { type: 'x', subjectType: 'asset', subjectId: 'y' });
  await new Promise((r) => setTimeout(r, 100));
  process.off('uncaughtException', note);
  expect(errors).toEqual([]);
});

test('an open form cannot undo a link someone else added from the other side', async () => {
  const location = (await a.post('/locations', { name: 'Boiler room' })).body;
  const vendor = (await a.post('/vendors', { name: 'Pipes Co' })).body;
  await a.patch(`/vendors/${vendor.id}`, { version: vendor.version, locationIds: [location.id] });
  expect((await a.patch(`/locations/${location.id}`, { version: location.version, name: 'Boiler', vendorIds: [] })).status).toBe(409);

  const openVendor = (await a.get(`/vendors/${vendor.id}`)).body;
  const other = (await a.post('/locations', { name: 'Roof', vendorIds: [vendor.id] })).body;
  expect((await a.patch(`/vendors/${vendor.id}`, { version: openVendor.version, locationIds: [location.id] })).status).toBe(409);
  expect((await a.get(`/locations/${other.id}`)).body.vendors).toHaveLength(1);
});

test('an open team form cannot drop someone who just joined, and invitation links are marked sensitive', async () => {
  const team = (await a.post('/teams', { name: 'Grounds' })).body;
  const role = (await a.get('/roles')).body.items[1].id;
  await a.post('/people/invites', { emails: ['joiner@example.com'], roleId: role, teamIds: [team.id] });
  const mail = (await t.db.select().from(emailOutbox).where(eq(emailOutbox.to, 'joiner@example.com')))[0]!;
  expect(mail.sensitive).toBe(true);
  const token = /invite\/([\w-]+)/.exec(mail.text)![1];
  expect((await new Client(t.app).post(`/invites/${token}/accept`, { name: 'Jo', password: PASSWORD })).status).toBe(200);
  expect((await a.patch(`/teams/${team.id}`, { version: team.version, members: [] })).status).toBe(409);
});

test('each organization saves one change at a time', async () => {
  const ctx = await ctxFor(t, a);
  const held = await inTx(ctx, async (tx) => ((await tx.db.execute(sql`select 1 from pg_locks where locktype = 'advisory' and granted`)) as unknown as { rows: unknown[] }).rows.length);
  expect(held).toBe(1);
});

test('database refusals become clear messages', async () => {
  const same = { name: 'Twin', email: 'twin@example.com' };
  await t.db.insert(users).values({ ...same, id: crypto.randomUUID() });
  const err = await t.db.insert(users).values({ ...same, id: crypto.randomUUID() }).then(() => null, (e: unknown) => e);
  expect(databaseError(err)).toBeInstanceOf(AppError);
  expect(databaseError(err)!.code).toBe('stale');
  expect(databaseError(new Error('other'))).toBeNull();
  expect((await a.post('/workorders', { title: 'bad \u0000 letter' })).status).toBe(422);
  expect((await a.get('/workorders?q=%00')).status).toBe(422);
  expect((await a.post('/workorders', { title: 'Year zero', dueDate: '0000-01-01' })).status).toBe(422);
});

test('empty text counts as empty, and "not" filters keep records with nothing there', async () => {
  const asset = (await a.post('/assets', { name: 'Plain' })).body;
  await a.post('/assets', { name: 'Branded', manufacturer: 'Acme' });
  expect(await names(`/assets?${filter('manufacturer', 'is_empty')}`)).toEqual(['Plain']);
  expect(await names(`/assets?${filter('manufacturer', 'is_not_empty')}`)).toEqual(['Branded']);

  await a.post(`/assets/${asset.id}/status`, { status: 'offline', downtimeType: 'planned' });
  await a.post('/workorders', { title: 'No asset' });
  await a.post('/workorders', { title: 'Offline asset', assetId: asset.id });
  expect(await names(`/workorders?${filter('assetStatus', 'not_in', ['offline'])}`)).toEqual(['No asset']);
  expect(await names(`/workorders?${filter('assetTypes', 'is_empty')}&sort=title:asc`)).toEqual(['No asset', 'Offline asset']);
});

test('people without access to work orders cannot be mentioned', async () => {
  const requester = await addMember(t, a.orgId, 'requester');
  const wo = (await a.post('/workorders', { title: 'Private' })).body;
  expect((await a.post(`/workorders/${wo.id}/comments`, { body: 'hi', mentions: [requester.userId] })).status).toBe(422);
});

test('deleting a role takes its open invitations into account', async () => {
  const role = (await a.post('/roles', { name: 'Helper', permissions: ['asset.view'] })).body;
  const target = (await a.get('/roles')).body.items[1];
  await a.post('/people/invites', { emails: ['helper@example.com'], roleId: role.id });
  expect((await a.del(`/roles/${role.id}`)).status).toBe(422);
  expect((await a.del(`/roles/${role.id}`, { reassignToRoleId: target.id })).status).toBe(200);
  const invite = (await a.get('/people/invites')).body.items.find((i: any) => i.email === 'helper@example.com');
  expect(invite.role.id).toBe(target.id);
});

test('a limited person can finish and hand over work in one step, and their screen hears about it', async () => {
  const limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
  const wo = (await a.post('/workorders', { title: 'Hand over', assigneeIds: [limited.userId] })).body;
  const heard: Published[] = [];
  const stop = t.app.events.add({ orgId: a.orgId, userId: limited.userId, send: (e) => heard.push(e), close() {} });
  const { results } = (await limited.post('/workorders/bulk', { ids: [wo.id], change: { status: 'in_progress', assigneeIds: [a.userId] } })).body;
  stop();
  expect(results).toEqual([{ id: wo.id, ok: true }]);
  expect(heard.map((e) => e.type)).toEqual(['status_changed', 'updated']);
});
