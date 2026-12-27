import { mkdtempSync, rmSync } from 'node:fs';
import { createECDH, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { pushSubscriptions } from '../../src/server/db/schema/push';
import { startPush } from '../../src/server/modules/push/send';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

// Nothing leaves this computer: what would go to the maker of a phone is only noted.
const sent = vi.hoisted(() => ({ to: [] as string[], status: 201 }));
vi.mock('../../src/server/modules/integrations/deliver', async (original) => ({
  ...(await original<object>()),
  post: async (url: string) => (sent.to.push(url), { ok: sent.status < 300, httpStatus: sent.status, error: '' }),
}));

let t: TestApp;
let a: Client;
let pat: Client;
const dir = mkdtempSync(join(tmpdir(), 'hic-push-'));
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  pat = await addMember(t, a.orgId, 'full_user');
  startPush({ db: t.db, clock: t.clock, keysFile: join(dir, 'keys.json') });
});
afterAll(async () => {
  await t.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  Object.assign(sent, { to: [], status: 201 });
  await t.db.delete(pushSubscriptions);
});

const phone = (n: number | string) => {
  const ecdh = createECDH('prime256v1');
  return { endpoint: `https://push.example.com/${n}`, keys: { p256dh: ecdh.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
};
const switchOn = (c: Client, n: number | string) => c.put('/push/subscription', phone(n));
const assign = () => a.post('/workorders', { title: 'Tap', assigneeIds: [pat.userId] });

test('a phone gets the notices of whoever switched them on there', async () => {
  expect((await pat.get('/push')).body).toMatchObject({ publicKey: expect.any(String), devices: 0 });
  expect((await switchOn(pat, 1)).body.devices).toBe(1);
  await assign();
  await vi.waitFor(() => expect(sent.to).toEqual(['https://push.example.com/1']));
  await pat.put('/notifications/settings', { type: 'assigned', app: true, email: true, push: false });
  await assign();
  await new Promise((r) => setTimeout(r, 50));
  expect(sent.to).toHaveLength(1);
  await pat.put('/notifications/settings', { type: 'assigned', app: true, email: true, push: true });
});

test('a phone that someone else signs in on is no longer the first one’s', async () => {
  await switchOn(pat, 1);
  await switchOn(a, 1);
  expect((await pat.get('/push')).body.devices).toBe(0);
  await assign();
  await new Promise((r) => setTimeout(r, 50));
  expect(sent.to).toEqual([]);
});

test('a phone that took it back is forgotten', async () => {
  await switchOn(pat, 1);
  sent.status = 410;
  await assign();
  await vi.waitFor(async () => expect(await t.db.$count(pushSubscriptions)).toBe(0));
});

test('signing out ends the notices, and so does switching off', async () => {
  const lee = await addMember(t, a.orgId, 'full_user');
  await switchOn(lee, 1);
  await lee.post('/api/auth/sign-out');
  expect(await t.db.$count(pushSubscriptions, eq(pushSubscriptions.userId, lee.userId))).toBe(0);
  await switchOn(pat, 2);
  await a.post('/push/unsubscribe', { endpoint: 'https://push.example.com/2' });
  expect((await pat.get('/push')).body.devices).toBe(1);
  expect((await pat.post('/push/unsubscribe', { endpoint: 'https://push.example.com/2' })).body.devices).toBe(0);
});

test('only proper addresses are taken, and ten devices at most', async () => {
  expect((await pat.put('/push/subscription', { ...phone(1), endpoint: 'http://push.example.com/1' })).status).toBe(422);
  for (let n = 0; n < 12; n++) {
    t.clock.advance(1000);
    await switchOn(pat, n);
  }
  expect((await pat.get('/push')).body.devices).toBe(10);
});

test('a scanned code leads to what it belongs to, for those who may see it', async () => {
  const location = (await a.post('/locations', { name: 'Boiler room', code: 'LOC-1' })).body;
  const asset = (await a.post('/assets', { name: 'Boiler', locationId: location.id, code: 'AST-1' })).body;
  const look = async (c: Client, code: string) => c.get(`/codes/lookup?code=${encodeURIComponent(code)}`);
  expect((await look(a, 'LOC-1')).body).toMatchObject({ type: 'location', id: location.id, name: 'Boiler room' });
  expect((await look(a, ' AST-1 ')).body).toMatchObject({ type: 'asset', id: asset.id, location: { name: 'Boiler room' } });
  expect((await look(a, 'nothing')).status).toBe(404);
  expect((await look(await makeOrg(t, 'B'), 'AST-1')).status).toBe(404);
  await a.del(`/assets/${asset.id}`);
  expect((await look(a, 'AST-1')).status).toBe(404);
});
