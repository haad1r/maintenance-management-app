import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { addMember, Client, makeOrg, PASSWORD, testApp, type TestApp } from '../helpers/app';

let t: TestApp;
let admin: Client;
let other: Client;
let roleIds: Record<string, string>;
beforeAll(async () => {
  t = await testApp();
  admin = await makeOrg(t);
  other = await makeOrg(t, 'Other');
  roleIds = Object.fromEntries((await admin.get('/roles')).body.items.map((r: any) => [r.preset, r.id]));
});
afterAll(() => t?.close());

const mail = async (to: string) => (await t.db.select().from(emailOutbox).where(eq(emailOutbox.to, to))).map((m) => /invite\/([\w-]+)/.exec(m.text)![1]!);
const invite = (email: string, roleId = roleIds.full_user) => admin.post('/people/invites', { emails: [email], roleId });
const person = async (c: Client) => (await admin.get(`/people/${c.userId}`)).body;

test('people are listed with role, status and teams, and can be searched and filtered', async () => {
  const p = await addMember(t, admin.orgId, 'full_user', { name: 'Zed Finder' });
  const { body } = await admin.get('/people?q=zed');
  expect(body.total).toBe(1);
  expect(body.items[0]).toMatchObject({ id: p.userId, name: 'Zed Finder', active: true, status: 'active', role: { name: 'Full User' }, teams: [] });
  const filter = encodeURIComponent(JSON.stringify([{ field: 'role', op: 'in', values: [roleIds.administrator] }]));
  expect((await admin.get(`/people?filter=${filter}`)).body.items.map((i: any) => i.id)).toEqual([admin.userId]);
});

test('an invitation queues one email and lets the person join once', async () => {
  expect((await invite('  Joiner@Example.com ')).status).toBe(201);
  const [token, ...more] = await mail('joiner@example.com');
  expect(more).toEqual([]);
  const anon = new Client(t.app);
  expect((await anon.get(`/invites/${token}`)).body).toEqual({ organization: 'Alpha Center', email: 'joiner@example.com', hasAccount: false });
  expect((await anon.post(`/invites/${token}/accept`, { name: 'New Joiner', password: 'short' })).status).toBe(422);
  expect((await anon.post(`/invites/${token}/accept`, { name: 'New Joiner', password: PASSWORD })).status).toBe(200);
  expect((await anon.post(`/invites/${token}/accept`, { name: 'Again', password: PASSWORD })).status).toBe(404);
  await anon.signIn('joiner@example.com');
  expect((await anon.get('/me')).body).toMatchObject({ user: { name: 'New Joiner' }, role: { preset: 'full_user' } });
});

test('an invitation expires after 7 days', async () => {
  await invite('late@example.com');
  const [token] = await mail('late@example.com');
  t.clock.advance(7 * 86_400_000 - 1000);
  expect((await new Client(t.app).get(`/invites/${token}`)).status).toBe(200);
  t.clock.advance(1000);
  expect((await new Client(t.app).get(`/invites/${token}`)).status).toBe(404);
  expect((await new Client(t.app).post(`/invites/${token}/accept`, { name: 'Late', password: PASSWORD })).status).toBe(404);
});

test('resending replaces the old link, and revoking ends it', async () => {
  const id = (await invite('again@example.com')).body.items[0].id;
  expect((await admin.post(`/people/invites/${id}/resend`)).status).toBe(200);
  const [old, fresh] = await mail('again@example.com');
  expect((await new Client(t.app).get(`/invites/${old}`)).status).toBe(404);
  expect((await new Client(t.app).get(`/invites/${fresh}`)).status).toBe(200);
  expect((await admin.del(`/people/invites/${id}`)).status).toBe(200);
  expect((await new Client(t.app).get(`/invites/${fresh}`)).status).toBe(404);
  expect((await admin.get('/people/invites')).body.items.map((i: any) => i.email)).not.toContain('again@example.com');
});

test('members and people already invited cannot be invited, and a refusal invites nobody', async () => {
  const p = await addMember(t, admin.orgId);
  await invite('waiting@example.com');
  expect((await invite(p.email)).status).toBe(422);
  expect((await invite('waiting@example.com')).status).toBe(422);
  expect((await admin.post('/people/invites', { emails: ['fresh@example.com', p.email], roleId: roleIds.full_user })).status).toBe(422);
  expect(await mail('fresh@example.com')).toEqual([]);
  const many = Array.from({ length: 51 }, (_, i) => `m${i}@example.com`);
  expect((await admin.post('/people/invites', { emails: many, roleId: roleIds.full_user })).status).toBe(422);
  expect((await invite('not-an-email')).status).toBe(422);
});

test('someone with an account joins without their password or name changing', async () => {
  await invite(other.email);
  const [token] = await mail(other.email);
  const anon = new Client(t.app);
  expect((await anon.get(`/invites/${token}`)).body.hasAccount).toBe(true);
  expect((await anon.post(`/invites/${token}/accept`, { name: 'Renamed', password: 'a different password' })).status).toBe(200);
  expect((await anon.signIn(other.email, 'a different password')).status).toBe(401);
  expect((await anon.signIn(other.email)).status).toBe(200);
  const joined = (await admin.get(`/people/${other.userId}`)).body;
  expect(joined.status).toBe('active');
  expect(joined.name).not.toBe('Renamed');
});

test('role, visibility and scheduling can be changed; a stale change is refused', async () => {
  const p = await addMember(t, admin.orgId);
  const before = await person(p);
  const res = await admin.patch(`/people/${p.userId}`, { version: before.version, visibility: 'limited', schedulable: false, roleId: roleIds.requester });
  expect(res.status).toBe(200);
  expect(await person(p)).toMatchObject({ visibility: 'limited', schedulable: false, role: { id: roleIds.requester } });
  expect((await admin.patch(`/people/${p.userId}`, { version: before.version, visibility: 'full' })).status).toBe(409);
});

test('a deactivated person is signed out, and reactivating restores access', async () => {
  const p = await addMember(t, admin.orgId);
  expect((await admin.post(`/people/${p.userId}/deactivate`)).status).toBe(200);
  expect((await p.get('/me')).status).toBe(401);
  expect(await person(p)).toMatchObject({ active: false, status: 'deactivated' });
  expect((await admin.post(`/people/${p.userId}/reactivate`)).status).toBe(200);
  expect((await p.get('/me')).status).toBe(200);
});

test('the last Administrator cannot be deactivated or demoted', async () => {
  const solo = await makeOrg(t, 'Solo');
  const me = (await solo.get(`/people/${solo.userId}`)).body;
  const full = (await solo.get('/roles')).body.items[1].id;
  expect((await solo.post(`/people/${solo.userId}/deactivate`)).status).toBe(422);
  expect((await solo.patch(`/people/${solo.userId}`, { version: me.version, roleId: full })).status).toBe(422);
});

test('two Administrators removing each other at once leaves one', async () => {
  const one = await makeOrg(t, 'Pair');
  const two = await addMember(t, one.orgId, 'administrator');
  const results = await Promise.all([one.post(`/people/${two.userId}/deactivate`), two.post(`/people/${one.userId}/deactivate`)]);
  expect(results.filter((r) => r.status === 200)).toHaveLength(1);
});

test('a Full User can look but not manage', async () => {
  const p = await addMember(t, admin.orgId);
  expect((await p.get('/people')).status).toBe(200);
  expect((await p.get('/people/invites')).status).toBe(403);
  expect((await p.post('/people/invites', { emails: ['x@example.com'], roleId: roleIds.full_user })).status).toBe(403);
  expect((await p.post(`/people/${admin.userId}/deactivate`)).status).toBe(403);
  expect((await p.patch(`/people/${p.userId}`, { version: 1, roleId: roleIds.administrator })).status).toBe(403);
});

test('a people manager cannot hand out or take away a role stronger than their own', async () => {
  const role = (await admin.post('/roles', { name: 'HR', permissions: ['people.view', 'people.manage'] })).body;
  const p = await addMember(t, admin.orgId);
  await admin.patch(`/people/${p.userId}`, { version: 1, roleId: role.id });
  expect((await p.patch(`/people/${p.userId}`, { version: 2, roleId: roleIds.administrator })).status).toBe(403);
  expect((await p.post('/people/invites', { emails: ['boss@example.com'], roleId: roleIds.administrator })).status).toBe(403);
  expect((await p.post(`/people/${admin.userId}/deactivate`)).status).toBe(403);
});

test('another organization sees and changes nothing', async () => {
  const p = await addMember(t, admin.orgId);
  const stranger = await makeOrg(t, 'Stranger');
  const inviteId = (await invite('mine@example.com')).body.items[0].id;
  expect((await stranger.get('/people')).body.total).toBe(1);
  expect((await stranger.get(`/people/${p.userId}`)).status).toBe(404);
  expect((await stranger.post(`/people/${p.userId}/deactivate`)).status).toBe(404);
  expect((await stranger.patch(`/people/${p.userId}`, { version: 1, schedulable: false })).status).toBe(404);
  expect((await stranger.del(`/people/invites/${inviteId}`)).status).toBe(404);
  expect((await stranger.post(`/people/invites/${inviteId}/resend`)).status).toBe(404);
  expect((await stranger.post('/people/invites', { emails: ['y@example.com'], roleId: roleIds.full_user })).status).toBe(422);
});
