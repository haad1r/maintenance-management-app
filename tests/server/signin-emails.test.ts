import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { matchColumns } from '../../src/shared/imports';
import { addMember, Client, makeOrg, testApp, type TestApp } from '../helpers/app';

let t: TestApp;
let admin: Client;
let n = 0;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  admin = await makeOrg(t, `Org ${++n}`);
});

const ok = (r: { status: number; body: any }, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const mailTo = (email: string) => t.db.select().from(emailOutbox).where(eq(emailOutbox.to, email));
/** People brought over from a file, who have no password yet. */
async function bringOver(...names: string[]) {
  const rows = names.map((name) => [name, `${name.toLowerCase()}${n}@example.com`]);
  ok(await admin.post('/imports', { kind: 'users', rows, columns: matchColumns('users', ['Full Name', 'Email']) }));
  const { items } = ok(await admin.get('/people?limit=100'));
  return names.map((name) => items.find((p: any) => p.name === name));
}

it('someone brought over is emailed a link, chooses a password and signs in', async () => {
  const [robin] = await bringOver('Robin');
  expect(robin).toMatchObject({ signedUp: false });
  expect(ok(await admin.post('/people/sign-in-emails', { ids: [robin.id] }))).toEqual({ sent: 1 });
  const [mail] = await mailTo(robin.email);
  expect(mail).toMatchObject({ subject: `Choose your password for Org ${n}`, sensitive: true });
  expect(mail!.text).toContain(robin.email);
  const token = /set-password\?token=([^&\s]+)/.exec(mail!.text)![1];
  const them = new Client(t.app);
  ok(await them.post('/api/auth/reset-password', { token, newPassword: 'a brand new password' }));
  ok(await them.signIn(robin.email, 'a brand new password'));
  expect((await admin.get(`/people/${robin.id}`)).body).toMatchObject({ signedUp: true });
});

it('everyone without a password at once, and nobody who has one or has left', async () => {
  const [a, b, c] = await bringOver('Ash', 'Bay', 'Cove');
  ok(await admin.post(`/people/${c.id}/deactivate`));
  const member = await addMember(t, admin.orgId);
  expect(ok(await admin.post('/people/sign-in-emails', {}))).toEqual({ sent: 2 });
  for (const p of [a, b]) expect(await mailTo(p.email)).toHaveLength(1);
  expect(await mailTo(c.email)).toHaveLength(0);
  const { email } = ok(await admin.get(`/people/${member.userId}`));
  expect(await mailTo(email)).toHaveLength(0);
  const refused = await admin.post('/people/sign-in-emails', { ids: [member.userId] });
  expect(refused.status).toBe(422);
  expect(refused.body.error.message).toMatch(/already chosen a password/);
});

it('a newer link replaces the earlier one', async () => {
  const [robin] = await bringOver('Robin');
  ok(await admin.post('/people/sign-in-emails', { ids: [robin.id] }));
  ok(await admin.post('/people/sign-in-emails', { ids: [robin.id] }));
  const [first, second] = (await mailTo(robin.email)).map((m) => /token=([^&\s]+)/.exec(m.text)![1]);
  const them = new Client(t.app);
  expect((await them.post('/api/auth/reset-password', { token: first, newPassword: 'a brand new password' })).status).toBeGreaterThanOrEqual(400);
  ok(await them.post('/api/auth/reset-password', { token: second, newPassword: 'a brand new password' }));
});

it('only those who manage people may send them, and only to their own organization', async () => {
  const [robin] = await bringOver('Robin');
  const member = await addMember(t, admin.orgId);
  expect((await member.post('/people/sign-in-emails', { ids: [robin.id] })).status).toBe(403);
  const other = await makeOrg(t, `Other ${n}`);
  expect(ok(await other.post('/people/sign-in-emails', { ids: [robin.id] }))).toEqual({ sent: 0 });
  expect(await mailTo(robin.email)).toHaveLength(0);
});
