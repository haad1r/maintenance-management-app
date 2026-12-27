import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let boss: Client;
let worker: Client;
let bystander: Client;
beforeAll(async () => {
  t = await testApp();
  boss = await makeOrg(t);
  worker = await addMember(t, boss.orgId);
  bystander = await addMember(t, boss.orgId);
});
afterAll(() => t?.close());

const make = async (body: object, c = boss) => (await c.post('/workorders', { title: 'Job', ...body })).body;
const unread = async (c: Client, id: string) => (await c.get(`/workorders/${id}`)).body.unread;
const count = async (c: Client) => (await c.get('/workorders/unread-count')).body.count;
const read = async (c: Client, id: string, seq?: number) => c.post(`/workorders/${id}/read`, seq === undefined ? {} : { seq });

test('my own changes are never unread for me; another person’s are until I open it', async () => {
  const wo = await make({ assigneeIds: [worker.userId] });
  expect(await unread(boss, wo.id)).toBe(false);
  expect(await unread(worker, wo.id)).toBe(true);
  const before = await count(worker);
  expect((await read(worker, wo.id)).status).toBe(200);
  expect(await unread(worker, wo.id)).toBe(false);
  expect(await count(worker)).toBe(before - 1);

  await worker.post(`/workorders/${wo.id}/status`, { status: 'in_progress' });
  expect(await unread(worker, wo.id)).toBe(false);
  expect(await unread(boss, wo.id)).toBe(true);
  expect((await boss.get('/workorders?limit=100')).body.items.find((w: any) => w.id === wo.id).unread).toBe(true);
});

test('a change made while I am reading stays unread', async () => {
  const wo = await make({ assigneeIds: [worker.userId] });
  const seen = (await worker.get(`/workorders/${wo.id}/feed`)).body.items[0].seq;
  await boss.post(`/workorders/${wo.id}/comments`, { body: 'one more thing' });
  await read(worker, wo.id, seen);
  expect(await unread(worker, wo.id)).toBe(true);
  await read(worker, wo.id);
  await read(worker, wo.id, seen);
  expect(await unread(worker, wo.id)).toBe(false);
});

test('someone unrelated never sees it as unread, until they comment or their team is assigned', async () => {
  const wo = await make({ assigneeIds: [worker.userId] });
  expect(await unread(bystander, wo.id)).toBe(false);
  await bystander.post(`/workorders/${wo.id}/comments`, { body: 'I can help' });
  await read(bystander, wo.id);
  await worker.post(`/workorders/${wo.id}/comments`, { body: 'Thanks' });
  expect(await unread(bystander, wo.id)).toBe(true);

  const other = await make({});
  const team = (await boss.post('/teams', { name: 'Helpers', members: [{ userId: bystander.userId }] })).body;
  expect(await unread(bystander, other.id)).toBe(false);
  await boss.patch(`/workorders/${other.id}`, { version: 1, teamIds: [team.id] });
  expect(await unread(bystander, other.id)).toBe(true);
});

test('a deleted work order and work from before someone joined are not counted', async () => {
  const wo = await make({ assigneeIds: [worker.userId] });
  const before = await count(worker);
  await boss.del(`/workorders/${wo.id}`);
  expect(await count(worker)).toBe(before - 1);

  const team = (await boss.post('/teams', { name: 'Old hands' })).body;
  await make({ teamIds: [team.id] });
  t.clock.advance(60_000);
  const role = (await boss.get('/roles')).body.items[1].id;
  await boss.post('/people/invites', { emails: ['newbie@example.com'], roleId: role, teamIds: [team.id] });
  const { emailOutbox } = await import('../../src/server/db/schema/outbox');
  const token = /invite\/([\w-]+)/.exec((await t.db.select().from(emailOutbox)).at(-1)!.text)![1];
  const { Client: Browser, PASSWORD } = await import('../helpers/app');
  const newbie = new Browser(t.app);
  await newbie.post(`/invites/${token}/accept`, { name: 'Newbie', password: PASSWORD });
  await newbie.signIn('newbie@example.com');
  expect(await count(newbie)).toBe(0);
});

test('a hidden work order cannot be marked read', async () => {
  const limited = await addMember(t, boss.orgId, 'full_user', { visibility: 'limited' });
  const wo = await make({});
  expect((await read(limited, wo.id)).status).toBe(404);
});

test('everything can be marked as read at once, for me alone', async () => {
  const org = await makeOrg(t, 'Read Center');
  const pat = await addMember(t, org.orgId);
  for (const title of ['One', 'Two']) await pat.post('/workorders', { title, assigneeIds: [org.userId] });
  expect(await count(org)).toBe(2);
  expect((await org.post('/workorders/read-all')).status).toBe(200);
  expect(await count(org)).toBe(0);
  await org.post('/workorders', { title: 'Three', assigneeIds: [pat.userId] });
  expect(await count(pat)).toBe(1);
  await org.post('/workorders/read-all');
  expect(await count(pat)).toBe(1);
});
