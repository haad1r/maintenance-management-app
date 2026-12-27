import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { apiKeys } from '../../src/server/db/schema/integrations';
import { memberships } from '../../src/server/db/schema/org';
import { roles } from '../../src/server/db/schema/roles';
import { addMember, Client, makeOrg, testApp, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
});
afterAll(() => t?.close());

const newKey = async (by: Client, more: object = {}) => ok(await by.post('/api-keys', { name: 'Sensor', readOnly: false, ...more }), 201);
/** Another program, which has only the key. */
const call = (secret: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object) => new Client(t.app).send(method, url, body, { authorization: `Bearer ${secret}` });
const setRole = async (c: Client, preset: 'administrator' | 'requester') => {
  const all = await t.db.select().from(roles).where(eq(roles.organizationId, c.orgId));
  await t.db.update(memberships).set({ roleId: all.find((r) => r.preset === preset)!.id }).where(eq(memberships.id, c.membershipId));
};

test('a key does what its maker may do, and is shown once', async () => {
  const { key, secret } = await newKey(a);
  expect(secret).toMatch(/^hic_\S{30,}$/);
  expect(key).toMatchObject({ name: 'Sensor', readOnly: false, prefix: secret.slice(0, 10), createdBy: { id: a.userId }, lastUsedAt: null });
  const meter = ok(await a.post('/meters', { name: 'Boiler', unit: 'h' }), 201);
  ok(await call(secret, 'POST', `/meters/${meter.id}/readings`, { value: 12 }), 201);
  expect(ok(await call(secret, 'GET', `/meters/${meter.id}`)).last.value).toBe(12);
  const [listed] = ok(await a.get('/api-keys')).items;
  expect(listed.lastUsedAt).not.toBeNull();
  expect(JSON.stringify(listed)).not.toContain(secret);
  const [row] = await t.db.select().from(apiKeys).where(eq(apiKeys.id, key.id));
  expect(JSON.stringify(row)).not.toContain(secret.slice(10));
});

test('a key that may only read changes nothing', async () => {
  const { secret } = await newKey(a, { readOnly: true });
  expect((await call(secret, 'GET', '/workorders')).status).toBe(200);
  expect((await call(secret, 'POST', '/workorders', { title: 'x' })).status).toBe(403);
});

test('wrong, revoked and expired keys are refused, also next to a good cookie', async () => {
  const { key, secret } = await newKey(a, { expiresInDays: 1 });
  expect((await call('hic_wrong', 'GET', '/workorders')).status).toBe(401);
  expect((await a.send('GET', '/workorders', undefined, { authorization: 'Bearer hic_wrong' })).status).toBe(401);
  expect((await a.send('GET', '/workorders', undefined, { authorization: 'Basic abc' })).status).toBe(401);
  t.clock.advance(24 * 3600_000);
  expect((await call(secret, 'GET', '/workorders')).status).toBe(401);
  t.clock.set('2026-12-15T15:00:00Z');
  expect((await call(secret, 'GET', '/workorders')).status).toBe(200);
  ok(await a.del(`/api-keys/${key.id}`));
  expect((await call(secret, 'GET', '/workorders')).status).toBe(401);
  expect((await a.del(`/api-keys/${key.id}`)).status).toBe(404);
});

test('a key follows what happens to its maker', async () => {
  const boss = await addMember(t, a.orgId, 'administrator');
  const { secret } = await newKey(boss);
  expect((await call(secret, 'GET', '/people')).status).toBe(200);
  await setRole(boss, 'requester');
  expect((await call(secret, 'GET', '/people')).status).toBe(403);
  expect((await call(secret, 'GET', '/requests')).status).toBe(200);
  await setRole(boss, 'administrator');
  ok(await a.post(`/people/${boss.userId}/deactivate`));
  expect((await call(secret, 'GET', '/requests')).status).toBe(401);
});

test('keys cannot make keys, change a profile or sign in', async () => {
  const { secret } = await newKey(a);
  for (const [method, url] of [['GET', '/api-keys'], ['POST', '/api-keys'], ['GET', '/webhooks'], ['POST', '/webhooks'], ['PATCH', '/me'], ['GET', '/events']] as const) expect((await call(secret, method, url, method === 'GET' ? undefined : { name: 'x' })).status, url).toBe(403);
  expect(ok(await call(secret, 'GET', '/me')).user.id).toBe(a.userId);
  expect((await call(secret, 'GET', '/api/auth/get-session')).body).toBeNull();
});

test('only administrators have keys, each organization its own', async () => {
  const user = await addMember(t, a.orgId, 'full_user');
  expect((await user.get('/api-keys')).status).toBe(403);
  expect((await user.post('/api-keys', { name: 'x' })).status).toBe(403);
  const b = await makeOrg(t, 'B');
  const { key, secret } = await newKey(b);
  expect((await a.del(`/api-keys/${key.id}`)).status).toBe(404);
  expect(ok(await call(secret, 'GET', '/me')).organization.name).toBe('B');
});

test('a key is limited to 120 calls a minute, and guessing to a few', async () => {
  t.clock.advance(2 * 24 * 3600_000);
  const { secret } = await newKey(a);
  for (let i = 0; i < 120; i++) expect((await call(secret, 'GET', '/api-keys')).status).toBe(403);
  expect((await call(secret, 'GET', '/workorders')).status).toBe(429);
  t.clock.advance(61_000);
  expect((await call(secret, 'GET', '/workorders')).status).toBe(200);
  for (let i = 0; i < 20; i++) expect((await call(`hic_guess${i}`, 'GET', '/workorders')).status).toBe(401);
  expect((await call('hic_guess', 'GET', '/workorders')).status).toBe(429);
});
