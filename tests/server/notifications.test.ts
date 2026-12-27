import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, beforeAll, expect, test } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { sendReminders } from '../../src/server/modules/notifications/reminders';
import { addMember, makeOrg, ORIGIN, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let pat: Client;
let lee: Client;
let limited: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  lee = await addMember(t, a.orgId, 'full_user', { name: 'Lee' });
  limited = await addMember(t, a.orgId, 'full_user', { name: 'Limited', visibility: 'limited' });
});
afterAll(() => t?.close());
// Each test starts with nothing unread and no emails.
beforeEach(async () => {
  for (const c of [a, pat, lee, limited]) await c.post('/notifications/read');
  await t.db.delete(emailOutbox);
});

const list = async (c: Client) => (await c.get('/notifications')).body.items as any[];
const fresh = async (c: Client) => (await list(c)).filter((n) => !n.read);
const types = async (c: Client) => (await fresh(c)).map((n) => n.type);
const count = async (c: Client) => (await c.get('/notifications/unread-count')).body.count;
const emails = async () => (await t.db.select().from(emailOutbox)).map((e) => [e.to, e.subject]);
const make = async (c: Client, more: object) => {
  const res = await c.post('/workorders', { title: 'Fix the gate', ...more });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const remind = () => sendReminders({ db: t.db, clock: t.clock, events: t.app.events, baseUrl: ORIGIN });

test('being assigned is told once, with a link, and never to whoever did it', async () => {
  const wo = await make(a, { assigneeIds: [a.userId, pat.userId] });
  expect(await fresh(pat)).toEqual([expect.objectContaining({ type: 'assigned', title: 'Fix the gate', number: wo.number, path: `/workorders/${wo.id}`, actor: expect.objectContaining({ id: a.userId }), read: false })]);
  expect(await count(pat)).toBe(1);
  expect(await count(a)).toBe(0);
  expect(await emails()).toEqual([[pat.email, expect.stringContaining('assigned you to')]]);
  const [email] = await t.db.select().from(emailOutbox);
  expect(email!.text).toContain(`${ORIGIN}/workorders/${wo.id}`);
  // Only who is new to it hears about a change.
  await a.patch(`/workorders/${wo.id}`, { version: wo.version, assigneeIds: [pat.userId, lee.userId] });
  expect(await count(pat)).toBe(1);
  expect(await types(lee)).toEqual(['assigned']);
});

test('members of an assigned team count as assigned', async () => {
  const team = (await a.post('/teams', { name: 'Grounds', members: [{ userId: lee.userId, isAdmin: false }] })).body;
  const wo = await make(a, { teamIds: [team.id] });
  expect(await types(lee)).toEqual(['assigned']);
  await a.post(`/workorders/${wo.id}/status`, { status: 'on_hold' });
  expect((await fresh(lee))[0]).toMatchObject({ type: 'status_changed', detail: 'on_hold' });
});

test('a comment is told to those taking part, and a mention replaces it', async () => {
  const wo = await make(a, { assigneeIds: [pat.userId] });
  await a.post('/notifications/read');
  await pat.post('/notifications/read');
  await pat.post(`/workorders/${wo.id}/comments`, { body: 'The part came @Lee', mentions: [lee.userId] });
  expect(await types(a)).toEqual(['commented']);
  expect((await fresh(a))[0].detail).toBe('The part came @Lee');
  expect(await types(lee)).toEqual(['mentioned']);
  expect(await types(pat)).toEqual([]);
  // Lee was only mentioned, but takes part after answering.
  await a.post(`/workorders/${wo.id}/comments`, { body: 'Good' });
  expect(await types(lee)).toEqual(['mentioned']);
  await lee.post(`/workorders/${wo.id}/comments`, { body: 'On it' });
  await a.post(`/workorders/${wo.id}/comments`, { body: 'Thanks' });
  expect(await types(lee)).toEqual(['commented', 'mentioned']);
});

test('nobody hears about what they cannot see', async () => {
  const wo = await make(limited, {});
  await limited.post(`/workorders/${wo.id}/comments`, { body: 'Mine' });
  const other = await make(a, { assigneeIds: [limited.userId] });
  expect(await types(limited)).toEqual(['assigned']);
  await limited.post(`/workorders/${other.id}/comments`, { body: 'Hello' });
  await limited.post('/notifications/read');
  // No longer assigned, so no longer theirs to see.
  const now = (await a.get(`/workorders/${other.id}`)).body;
  await a.patch(`/workorders/${other.id}`, { version: now.version, assigneeIds: [] });
  await a.post(`/workorders/${other.id}/comments`, { body: 'Private now' });
  expect(await types(limited)).toEqual([]);
});

test('finishing work with parts of it tells people once', async () => {
  const main = await make(a, { assigneeIds: [pat.userId] });
  await make(a, { title: 'Part one', parentId: main.id });
  await pat.post('/notifications/read');
  await a.post(`/workorders/${main.id}/status`, { status: 'done' });
  expect(await types(pat)).toEqual(['status_changed']);
});

test('opening the work order marks what was said about it as read', async () => {
  const wo = await make(a, { assigneeIds: [pat.userId] });
  expect(await count(pat)).toBe(1);
  await pat.post(`/workorders/${wo.id}/read`);
  expect(await count(pat)).toBe(0);
});

test('requests are told to those who decide, and the answer to who asked', async () => {
  const asker = await addMember(t, a.orgId, 'requester', { name: 'Asker' });
  const one = (await asker.post('/requests', { title: 'Cold hall' })).body;
  const two = (await asker.post('/requests', { title: 'Loud fan' })).body;
  expect(await types(a)).toEqual(['request_new', 'request_new']);
  await a.post(`/requests/${one.id}/decline`, { reason: 'Summer is near' });
  await make(a, { requestId: two.id });
  expect((await fresh(asker)).map((n) => [n.type, n.detail, n.path])).toEqual([['request_approved', '', `/requests/${two.id}`], ['request_declined', 'Summer is near', `/requests/${one.id}`]]);
});

test('a conversation has one notice however many messages, none when muted, and reading it clears it', async () => {
  const talk = (await a.post('/conversations', { personIds: [pat.userId] })).body;
  const say = (body: string, more = {}) => a.post(`/conversations/${talk.id}/messages`, { body, ...more });
  await say('One');
  await say('Two');
  expect(await fresh(pat)).toEqual([expect.objectContaining({ type: 'message', detail: 'Two', path: `/messages/${talk.id}` })]);
  await pat.post(`/conversations/${talk.id}/read`);
  expect(await count(pat)).toBe(0);
  await pat.put(`/conversations/${talk.id}/muted`, { muted: true });
  await say('Three');
  expect(await count(pat)).toBe(0);
  // Emails about conversations are private, also in the Administrators' log.
  await t.db.delete(emailOutbox);
  // Being called by name gets through.
  await say('Four @Pat', { mentions: [pat.userId] });
  expect(await types(pat)).toEqual(['mentioned']);
  const [logged] = (await a.get('/emails')).body.items;
  expect(logged).toMatchObject({ to: pat.email, text: null });
});

test('each person chooses what they hear about, in the app and by email', async () => {
  const { body } = await pat.get('/notifications/settings');
  const asker = await addMember(t, a.orgId, 'requester');
  expect((await asker.get('/notifications/settings')).body.items.map((i: any) => i.type)).toEqual(['request_approved', 'request_declined']);
  expect(body.items).toContainEqual({ type: 'assigned', app: true, email: true, push: true });
  expect(body.items).toContainEqual({ type: 'commented', app: true, email: false, push: true });
  expect((await pat.put('/notifications/settings', { type: 'assigned', app: false, email: true, push: false })).status).toBe(200);
  await make(a, { assigneeIds: [pat.userId, lee.userId] });
  expect(await types(pat)).toEqual([]);
  expect(await types(lee)).toEqual(['assigned']);
  expect((await emails()).map(([to]) => to)).toContain(pat.email);
  await pat.put('/notifications/settings', { type: 'assigned', app: true, email: false, push: false });
  await t.db.delete(emailOutbox);
  await make(a, { assigneeIds: [pat.userId] });
  expect(await types(pat)).toEqual(['assigned']);
  expect(await emails()).toEqual([]);
  expect((await pat.put('/notifications/settings', { type: 'nothing', app: true, email: true, push: true })).status).toBe(422);
});

test('reminders come once per due date, on the organization’s clock', async () => {
  t.clock.set('2026-12-20T15:00:00Z');
  const wo = await make(a, { assigneeIds: [pat.userId], dueDate: '2026-12-22' });
  const timed = await make(a, { title: 'Timed', assigneeIds: [pat.userId], dueDate: '2026-12-23', dueTime: '15:00' });
  await pat.post('/notifications/read');
  await remind();
  expect(await types(pat)).toEqual([]);
  // Eight in the morning of the day before, in New York.
  t.clock.set('2026-12-21T12:59:00Z');
  await remind();
  expect(await types(pat)).toEqual([]);
  t.clock.set('2026-12-21T13:00:00Z');
  await remind();
  await remind();
  expect((await fresh(pat)).map((n) => [n.type, n.title, n.actor])).toEqual([['due_soon', 'Fix the gate', null]]);
  // With a time, a day ahead of it.
  t.clock.set('2026-12-22T20:00:00Z');
  await remind();
  expect((await fresh(pat)).map((n) => [n.type, n.title])).toEqual([['due_soon', 'Timed'], ['due_soon', 'Fix the gate']]);
  t.clock.set('2026-12-23T05:00:00Z');
  await remind();
  await remind();
  expect((await fresh(pat))[0]).toMatchObject({ type: 'overdue', title: 'Fix the gate' });
  expect(await fresh(pat)).toHaveLength(3);
  // Another date starts over; finished work is left alone.
  const now = (await a.get(`/workorders/${wo.id}`)).body;
  await a.patch(`/workorders/${wo.id}`, { version: now.version, dueDate: '2026-12-24' });
  await a.post(`/workorders/${timed.id}/status`, { status: 'done' });
  await pat.post('/notifications/read');
  t.clock.set('2026-12-25T06:00:00Z');
  await remind();
  expect((await fresh(pat)).map((n) => [n.type, n.title])).toEqual([['overdue', 'Fix the gate']]);
});

test('old work brings no flood, and work due the same day no early reminder', async () => {
  t.clock.set('2027-01-10T15:00:00Z');
  await make(a, { title: 'Long ago', assigneeIds: [lee.userId], dueDate: '2027-01-05' });
  await make(a, { title: 'Today', assigneeIds: [lee.userId], dueDate: '2027-01-10' });
  await make(a, { title: 'Nobody’s', dueDate: '2027-01-09' });
  for (const c of [a, lee]) await c.post('/notifications/read');
  await remind();
  expect(await types(lee)).toEqual([]);
  // Without anyone assigned, whoever made it is told.
  expect((await fresh(a)).map((n) => [n.type, n.title])).toEqual([['overdue', 'Nobody’s']]);
});

test('reminders go only to those who can open the work, or else to whoever made it', async () => {
  t.clock.set('2027-02-01T15:00:00Z');
  const asker = await addMember(t, a.orgId, 'requester', { name: 'Asker' });
  const team = (await a.post('/teams', { name: 'Askers', members: [{ userId: asker.userId, isAdmin: false }] })).body;
  await make(a, { title: 'Secret work', teamIds: [team.id], dueDate: '2027-02-04' });
  t.clock.set('2027-02-03T18:00:00Z');
  await t.db.delete(emailOutbox);
  await remind();
  expect(await types(asker)).toEqual([]);
  expect((await fresh(a)).map((n) => [n.type, n.title])).toEqual([['due_soon', 'Secret work']]);
  expect(await emails()).toEqual([[a.email, expect.stringContaining('Secret work is due soon')]]);
});

test('what was deleted or changed afterwards is not kept in notifications', async () => {
  const wo = await make(a, { assigneeIds: [pat.userId] });
  await pat.post('/notifications/read');
  const comment = (await a.post(`/workorders/${wo.id}/comments`, { body: 'The code is 1234 @Lee', mentions: [lee.userId] })).body.comment;
  await a.patch(`/comments/${comment.id}`, { body: 'Ask me for the code' });
  expect((await fresh(pat))[0].detail).toBe('Ask me for the code');
  await a.del(`/comments/${comment.id}`);
  expect([await types(pat), await types(lee)]).toEqual([[], []]);
  expect(JSON.stringify([await list(pat), await list(lee)])).not.toMatch(/1234|for the code/);

  const { id } = (await a.post('/conversations', { personIds: [lee.userId] })).body;
  const message = (await a.post(`/conversations/${id}/messages`, { body: 'oops private' })).body;
  await a.patch(`/messages/${message.id}`, { body: 'oops again' });
  expect((await fresh(lee))[0].detail).toBe('oops again');
  await a.del(`/messages/${message.id}`);
  expect(JSON.stringify(await list(lee))).not.toContain('oops');
});

test('an email about a conversation does not name it or its writer in the subject', async () => {
  const { id } = (await pat.post('/conversations', { personIds: [lee.userId], name: 'About the boss' })).body;
  await pat.post(`/conversations/${id}/messages`, { body: 'Look @Lee', mentions: [lee.userId] });
  expect(await emails()).toEqual([[lee.email, 'You were mentioned in a message']]);
  const [email] = await t.db.select().from(emailOutbox);
  expect(email!.text).toContain('Pat mentioned you in About the boss');
  expect(JSON.stringify((await a.get('/emails')).body)).not.toContain('About the boss');
});

test('notifications are one’s own, and can be read one by one', async () => {
  await make(a, { title: 'First', assigneeIds: [lee.userId] });
  await make(a, { title: 'Second', assigneeIds: [lee.userId] });
  const [second, first] = await fresh(lee);
  await pat.post('/notifications/read', { ids: [first.id] });
  expect(await count(lee)).toBe(2);
  await lee.post('/notifications/read', { ids: [first.id] });
  expect((await fresh(lee)).map((n) => n.title)).toEqual(['Second']);
  const page = (await lee.get('/notifications?limit=1')).body;
  expect(page).toMatchObject({ items: [{ id: second.id }], more: true });
  expect((await lee.get(`/notifications?limit=1&before=${second.seq}`)).body.items[0].id).toBe(first.id);
});

test('someone who left gets nothing', async () => {
  const gone = await addMember(t, a.orgId, 'full_user', { name: 'Gone' });
  const wo = await make(gone, {});
  const person = (await a.get(`/people/${gone.userId}`)).body;
  expect((await a.post(`/people/${gone.userId}/deactivate`, { version: person.version })).status).toBe(200);
  await t.db.delete(emailOutbox);
  await a.post(`/workorders/${wo.id}/status`, { status: 'in_progress' });
  expect((await t.db.select().from(emailOutbox).where(eq(emailOutbox.to, gone.email))).length).toBe(0);
});
