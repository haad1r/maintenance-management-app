import { afterAll, beforeAll, expect, test } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { addMember, makeOrg, PASSWORD, testApp, Client, type TestApp } from '../helpers/app';
import { png, upload } from '../helpers/files';

let t: TestApp;
let admin: Client;
let worker: Client;
let other: Client;
beforeAll(async () => {
  t = await testApp();
  admin = await makeOrg(t);
  worker = await addMember(t, admin.orgId, 'requester');
  other = await makeOrg(t, 'Beta Center');
});
afterAll(() => t?.close());

test('people change their own name and picture, and others see it', async () => {
  const picture = (await upload(t, worker, 'me.png', await png())).body;
  const saved = await worker.patch('/me', { name: '  Pat Newname ', pictureId: picture.id });
  expect(saved.status).toBe(200);
  expect(saved.body.user).toMatchObject({ name: 'Pat Newname', image: picture.id });
  const seen = (await admin.get(`/people/${worker.userId}`)).body;
  expect(seen).toMatchObject({ name: 'Pat Newname', avatarUrl: `/api/v1/files/${picture.id}/thumbnail` });
  expect((await admin.get(seen.avatarUrl)).status).toBe(200);
  expect((await worker.patch('/me', { pictureId: null })).body.user).toMatchObject({ name: 'Pat Newname', image: null });
});

test('a profile needs a name and a picture of one’s own organization', async () => {
  expect((await worker.patch('/me', { name: ' ' })).body.error.fields.name).toBe('Enter a name.');
  const theirs = (await upload(t, other, 'x.png', await png())).body;
  expect((await worker.patch('/me', { pictureId: theirs.id })).status).toBe(422);
  const before = (await worker.get('/me')).body.user.email;
  await worker.patch('/me', { email: 'else@example.com' });
  expect((await worker.get('/me')).body.user.email).toBe(before);
});

test('people see their sessions and sign the others out', async () => {
  const second = new Client(t.app);
  await second.signIn(worker.email);
  const sessions = (await worker.get('/api/auth/list-sessions')).body;
  expect(sessions.length).toBeGreaterThanOrEqual(2);
  expect((await worker.post('/api/auth/revoke-other-sessions')).status).toBe(200);
  expect((await second.get('/me')).status).toBe(401);
  expect((await worker.get('/me')).status).toBe(200);
});

test('changing the password needs the current one', async () => {
  const change = (currentPassword: string) => worker.post('/api/auth/change-password', { currentPassword, newPassword: 'another long password', revokeOtherSessions: true });
  expect((await change('wrong password here')).status).toBeGreaterThanOrEqual(400);
  expect((await change(PASSWORD)).status).toBe(200);
  expect((await worker.get('/me')).status).toBe(200);
  expect((await new Client(t.app).signIn(worker.email)).status).not.toBe(200);
});

test('Administrators see which emails are waiting, but never a private link', async () => {
  const roles = (await admin.get('/roles')).body.items;
  await admin.post('/people/invites', { emails: ['new@example.com'], roleId: roles[0].id });
  await t.db.insert(emailOutbox).values([
    { organizationId: admin.orgId, to: 'a@example.com', subject: 'Weekly summary', text: 'All good.' },
    { organizationId: other.orgId, to: 'b@example.com', subject: 'Not yours', text: 'Secret' },
  ]);
  const { items, total } = (await admin.get('/emails')).body;
  expect(total).toBe(2);
  expect(items[0]).toMatchObject({ to: 'a@example.com', subject: 'Weekly summary', text: 'All good.', sentAt: null });
  expect(items[1]).toMatchObject({ to: 'new@example.com', text: null });
  expect(JSON.stringify(items)).not.toContain('/invite/');
  expect((await worker.get('/emails')).status).toBe(403);
});

test('people can be sorted by role', async () => {
  const names = (await admin.get('/people?sort=role:asc')).body.items.map((p: any) => p.role.name);
  expect(names).toEqual([...names].sort());
});
