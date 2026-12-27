import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let limited: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
});
beforeEach(() => t.clock.set('2026-12-15T15:00:00Z'));
afterAll(() => t?.close());

const post = (body: Record<string, unknown>, c = a) => c.post('/workorders', { title: 'Job', ...body });
const make = async (body: Record<string, unknown> = {}, c = a) => {
  const res = await post(body, c);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const get = async (id: string, c = a) => (await c.get(`/workorders/${id}`)).body;
const status = (id: string, to: string, c = a) => c.post(`/workorders/${id}/status`, { status: to });

test('a sub-work order takes what it was not given from its parent', async () => {
  const team = (await a.post('/teams', { name: 'Paint' })).body;
  const category = (await a.post('/categories', { name: 'Interior' })).body;
  const vendor = (await a.post('/vendors', { name: 'Paints Inc' })).body;
  const location = (await a.post('/locations', { name: 'Hall' })).body;
  const parent = await make({
    title: 'Repaint', assigneeIds: [limited.userId], teamIds: [team.id], dueDate: '2026-12-20', dueTime: '12:00', startDate: '2026-12-18', workType: 'preventive', priority: 'high',
    categoryIds: [category.id], vendorIds: [vendor.id], locationId: location.id, description: 'All of it',
  });
  const sub = await make({ title: 'Buy paint', parentId: parent.id, priority: 'low', dueDate: '2026-12-19' });
  expect(sub).toMatchObject({
    parent: { id: parent.id, number: parent.number, title: 'Repaint', status: 'open' }, subs: [], priority: 'low', dueDate: '2026-12-19', dueTime: null, startDate: '2026-12-18', workType: 'preventive',
    assignees: [{ id: limited.userId }], teams: [{ name: 'Paint' }], categories: [{ name: 'Interior' }], vendors: [{ name: 'Paints Inc' }], location: null, description: '',
  });
  expect(await get(parent.id)).toMatchObject({ parent: null, subs: [{ id: sub.id, number: sub.number, title: 'Buy paint', status: 'open' }] });
});

test('a team that has gone is not passed on', async () => {
  const team = (await a.post('/teams', { name: 'Gone' })).body;
  const parent = await make({ teamIds: [team.id] });
  await a.del(`/teams/${team.id}`);
  expect((await make({ parentId: parent.id })).teams).toEqual([]);
});

test('there is one level, under work that is still open, and only the parent repeats', async () => {
  const parent = await make();
  const sub = await make({ parentId: parent.id });
  expect((await post({ parentId: sub.id })).status).toBe(422);
  expect((await post({ parentId: parent.id, dueDate: '2026-12-20', recurrence: { kind: 'daily', every: 1 } })).status).toBe(422);
  expect((await a.patch(`/workorders/${sub.id}`, { version: 1, dueDate: '2026-12-20', recurrence: { kind: 'daily', every: 1 } })).status).toBe(422);
  await status(parent.id, 'done');
  expect((await post({ parentId: parent.id })).body.error.message).toBe('Reopen the main work order before adding to it.');
  const other = await makeOrg(t, 'Other');
  expect((await post({ parentId: parent.id }, other)).status).toBe(404);
});

test('finishing the parent finishes what is open under it, and not the other way round', async () => {
  const parent = await make();
  const [x, y] = [await make({ title: 'x', parentId: parent.id }), await make({ title: 'y', parentId: parent.id })];
  await status(x.id, 'done');
  await status(y.id, 'on_hold');
  expect((await get(parent.id)).status).toBe('open');
  t.clock.set('2026-12-16T15:00:00Z');
  expect((await status(parent.id, 'done')).body.subs.map((s: any) => s.status)).toEqual(['done', 'done']);
  expect((await get(x.id)).completedAt).toBe('2026-12-15T15:00:00.000Z');
  expect((await get(y.id)).completedAt).toBe('2026-12-16T15:00:00.000Z');
  const feed = (await a.get(`/workorders/${y.id}/feed`)).body.items;
  expect(feed[0]).toMatchObject({ verb: 'status_changed', changes: { status: { from: 'on_hold', to: 'done' } } });
});

test('repeating work comes back with its subs, open and at the same distance', async () => {
  const parent = await make({ dueDate: '2026-12-15', recurrence: { kind: 'weekly', every: 1, weekdays: [2] } });
  const first = await make({ title: 'Drain', parentId: parent.id, dueDate: '2026-12-13' });
  await make({ title: 'Refill', parentId: parent.id, dueDate: null });
  const removed = await make({ title: 'Removed', parentId: parent.id });
  await a.del(`/workorders/${removed.id}`);
  await status(first.id, 'done');
  const { next } = (await status(parent.id, 'done')).body;
  const { subs } = await get(next.id);
  expect(subs.map((s: any) => [s.title, s.status])).toEqual([['Drain', 'open'], ['Refill', 'open']]);
  expect((await get(subs[0].id)).dueDate).toBe('2026-12-20');
  expect((await get(subs[1].id)).dueDate).toBeNull();
});

test('deleting the parent deletes its subs, for those who may delete them', async () => {
  const p = await addMember(t, a.orgId);
  const role = (await a.post('/roles', { name: 'Own only', permissions: ['workorder.view', 'workorder.create', 'workorder.delete_own'] })).body;
  await a.patch(`/people/${p.userId}`, { version: 1, roleId: role.id });
  const parent = await make({}, p);
  const sub = await make({ parentId: parent.id });
  expect((await p.del(`/workorders/${parent.id}`)).status).toBe(403);
  expect((await a.del(`/workorders/${parent.id}`)).status).toBe(200);
  expect((await a.get(`/workorders/${sub.id}`)).status).toBe(404);
});

test('limited people see only the parts they may open', async () => {
  const parent = await make({ title: 'Big job' });
  const theirs = await make({ title: 'Theirs', parentId: parent.id, assigneeIds: [limited.userId] });
  expect((await get(theirs.id, limited)).parent).toBeNull();
  const shared = await make({ title: 'Shared', assigneeIds: [limited.userId] });
  await make({ title: 'Hidden', parentId: shared.id, assigneeIds: [] });
  const seen = await get(shared.id, limited);
  expect(seen.subs).toEqual([]);
  expect((await status(shared.id, 'done', limited)).status).toBe(200);
  expect((await get(shared.id)).subs[0].status).toBe('done');
});

test('work can be filtered by its level', async () => {
  const org = await makeOrg(t, 'Levels');
  const parent = await make({ title: 'Parent' }, org);
  await make({ title: 'Sub', parentId: parent.id }, org);
  await make({ title: 'Alone' }, org);
  const ask = async (value: string) => (await org.get(`/workorders?filter=${encodeURIComponent(JSON.stringify([{ field: 'level', op: 'in', values: [value] }]))}`)).body.items?.map((w: any) => w.title);
  expect(await ask('parent')).toEqual(['Parent']);
  expect(await ask('sub')).toEqual(['Sub']);
});
