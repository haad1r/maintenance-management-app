import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { memberships } from '../../src/server/db/schema/org';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { setupFirstOrganization } from '../../src/server/modules/auth/setup';
import { addMember, Client, makeOrg, PASSWORD, testApp, type TestApp } from '../helpers/app';

let t: TestApp;
let admin: Client;
beforeAll(async () => {
  t = await testApp();
  admin = await makeOrg(t);
});
afterAll(() => t?.close());
afterEach(() => vi.useRealTimers());

const outbox = (to: string) => t.db.select().from(emailOutbox).where(eq(emailOutbox.to, to));
const tokenIn = (text: string) => /token=([\w-]+)/.exec(text)![1]!;

test('there is no public sign-up', async () => {
  const res = await new Client(t.app).post('/api/auth/sign-up/email', { email: 'new@example.com', password: PASSWORD, name: 'New' });
  expect(res.status).toBe(403);
  expect(res.body.error.code).toBe('forbidden');
});

test('the session cookie is HttpOnly and SameSite=Lax', async () => {
  const res = await new Client(t.app).signIn(admin.email);
  const cookie = [res.headers['set-cookie']].flat().find((c) => String(c).includes('session_token'));
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
});

test('me returns the person, organization, role and permissions', async () => {
  const { status, body } = await admin.get('/me');
  expect(status).toBe(200);
  expect(body.user.email).toBe(admin.email);
  expect(body.organization.name).toBe('Alpha Center');
  expect(body.role.preset).toBe('administrator');
  expect(body.permissions).toContain('org.manage');
});

test('me without a session is unauthenticated', async () => {
  const res = await new Client(t.app).get('/me');
  expect(res.status).toBe(401);
  expect(res.body.error.code).toBe('unauthenticated');
});

test('a wrong password and an unknown email look the same', async () => {
  const wrong = await new Client(t.app).signIn(admin.email, 'not the password');
  const unknown = await new Client(t.app).signIn('nobody@example.com', 'not the password');
  expect(wrong.status).toBe(401);
  expect(unknown.status).toBe(401);
  expect(wrong.body).toEqual(unknown.body);
});

test('the sixth failed attempt within a minute is rate limited, and a minute later it is not', async () => {
  const c = new Client(t.app);
  for (let i = 0; i < 5; i++) expect((await c.signIn('limited@example.com', 'nope nope nope')).status).toBe(401);
  const sixth = await c.signIn('limited@example.com', 'nope nope nope');
  expect(sixth.status).toBe(429);
  expect(sixth.body.error.code).toBe('rate_limited');
  t.clock.advance(61_000);
  expect((await c.signIn('limited@example.com', 'nope nope nope')).status).toBe(401);
});

test('asking for a reset does not reveal whether the email is known', async () => {
  const p = await addMember(t, admin.orgId);
  const known = await new Client(t.app).post('/api/auth/request-password-reset', { email: p.email });
  const unknown = await new Client(t.app).post('/api/auth/request-password-reset', { email: 'ghost@example.com' });
  expect(known.status).toBe(200);
  expect(known.status).toBe(unknown.status);
  expect(known.body).toEqual(unknown.body);
  expect(await outbox(p.email)).toHaveLength(1);
  expect(await outbox('ghost@example.com')).toHaveLength(0);
});

test('a reset link works once and refuses short passwords', async () => {
  const p = await addMember(t, admin.orgId);
  await new Client(t.app).post('/api/auth/request-password-reset', { email: p.email });
  const token = tokenIn((await outbox(p.email))[0]!.text);
  const anon = new Client(t.app);
  const short = await anon.post('/api/auth/reset-password', { token, newPassword: 'seven77' });
  expect(short.status).toBe(422);
  // Eight characters are enough.
  expect((await anon.post('/api/auth/reset-password', { token, newPassword: 'eight888' })).status).toBe(200);
  expect((await anon.post('/api/auth/reset-password', { token, newPassword: 'another new password' })).status).toBe(422);
  expect((await anon.signIn(p.email, 'eight888')).status).toBe(200);
  expect((await p.get('/me')).status).toBe(401);
});

test('a reset link expires after an hour', async () => {
  const p = await addMember(t, admin.orgId);
  await new Client(t.app).post('/api/auth/request-password-reset', { email: p.email });
  const token = tokenIn((await outbox(p.email))[0]!.text);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61 * 60_000 });
  const res = await new Client(t.app).post('/api/auth/reset-password', { token, newPassword: 'a brand new password' });
  expect(res.status).toBe(422);
});

test('signing out other sessions keeps the current one', async () => {
  const p = await addMember(t, admin.orgId);
  const other = new Client(t.app);
  await other.signIn(p.email);
  expect((await other.get('/me')).status).toBe(200);
  expect((await p.post('/api/auth/revoke-other-sessions')).status).toBe(200);
  expect((await other.get('/me')).status).toBe(401);
  expect((await p.get('/me')).status).toBe(200);
});

test('a deactivated person loses access on an existing session', async () => {
  const p = await addMember(t, admin.orgId);
  await t.db.update(memberships).set({ status: 'deactivated' }).where(eq(memberships.id, p.membershipId));
  const res = await p.get('/me');
  expect(res.status).toBe(401);
});

test('a change sent from another website is refused', async () => {
  const res = await admin.send('POST', '/api/auth/sign-out', {}, { origin: 'https://evil.example' });
  expect(res.status).toBe(403);
  expect((await admin.get('/me')).status).toBe(200);
});

test('setup creates the first Administrator once and gives a working link', async () => {
  const fresh = await testApp();
  try {
    const input = { org: 'First Center', name: 'First Admin', email: 'First@Example.com' };
    const link = await setupFirstOrganization(fresh.db, input, { baseUrl: 'http://localhost:5173', now: fresh.clock.now() });
    await expect(setupFirstOrganization(fresh.db, input, { baseUrl: 'http://localhost:5173', now: fresh.clock.now() })).rejects.toThrow(/already/i);
    const c = new Client(fresh.app);
    expect((await c.post('/api/auth/reset-password', { token: tokenIn(link), newPassword: PASSWORD })).status).toBe(200);
    expect((await c.signIn('first@example.com')).status).toBe(200);
    expect((await c.get('/me')).body.role.preset).toBe('administrator');
  } finally {
    await fresh.close();
  }
});
