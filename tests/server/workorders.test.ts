import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { activity } from '../../src/server/db/schema/activity';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { download, png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let b: Client;
let limited: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
  limited = await addMember(t, a.orgId, 'full_user', { name: 'Lee Limited', visibility: 'limited' });
});
beforeEach(() => t.clock.set('2026-12-15T15:00:00Z'));
afterAll(() => t?.close());

const make = async (body: Record<string, unknown>, c = a) => {
  const res = await c.post('/workorders', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const q = (...filters: object[]) => `limit=100&filter=${encodeURIComponent(JSON.stringify(filters))}`;
const titles = async (path: string, c = a) => (await c.get(path)).body.items?.map((x: any) => x.title);
const history = async (id: string) => (await t.db.select().from(activity).where(eq(activity.subjectId, id))).sort((x, y) => x.seq - y.seq);

test('twenty created at once are numbered 1 to 20', async () => {
  const org = await makeOrg(t, 'Counting');
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => make({ title: `Job ${i}` }, org)));
  expect(all.map((w) => w.number).sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  expect((await make({ title: 'First here' }, b)).number).toBe(1);
});

test('a work order keeps every field', async () => {
  const location = (await a.post('/locations', { name: 'Gym' })).body;
  const asset = (await a.post('/assets', { name: 'Scoreboard', criticality: 'normal' })).body;
  const team = (await a.post('/teams', { name: 'AV' })).body;
  const category = (await a.post('/categories', { name: 'Electrical', icon: 'zap' })).body;
  const vendor = (await a.post('/vendors', { name: 'Signs Inc' })).body;
  const pic = (await upload(t, a, 'p.png', await png())).body;
  const wo = await make({
    title: 'Fix scoreboard', description: 'Left half is dark', priority: 'high', workType: 'reactive', locationId: location.id, assetId: asset.id,
    assigneeIds: [limited.userId], teamIds: [team.id], estimatedMinutes: 90, dueDate: '2026-12-20', dueTime: '17:00', startDate: '2026-12-18', startTime: '09:00',
    categoryIds: [category.id], vendorIds: [vendor.id], pictures: [pic.id],
  });
  expect(wo).toMatchObject({
    title: 'Fix scoreboard', description: 'Left half is dark', status: 'open', priority: 'high', workType: 'reactive', estimatedMinutes: 90,
    dueDate: '2026-12-20', dueTime: '17:00', startDate: '2026-12-18', startTime: '09:00', overdue: false, completedAt: null, completedBy: null,
    location: { name: 'Gym' }, asset: { name: 'Scoreboard', status: 'online', criticality: 'normal' }, assignees: [{ name: 'Lee Limited', active: true }],
    teams: [{ name: 'AV' }], categories: [{ name: 'Electrical', icon: 'zap' }], vendors: [{ name: 'Signs Inc' }], createdBy: { id: a.userId },
  });
  expect(wo.pictures).toHaveLength(1);
});

test('the defaults are open, no priority, reactive and unassigned', async () => {
  expect(await make({ title: 'Plain' })).toMatchObject({ status: 'open', priority: 'none', workType: 'reactive', assignees: [], teams: [], dueDate: null });
});

test('done records who and when, going back clears it, and both are in the history', async () => {
  const wo = await make({ title: 'Finish me' });
  const done = (await a.post(`/workorders/${wo.id}/status`, { status: 'done' })).body;
  expect(done).toMatchObject({ status: 'done', completedBy: { id: a.userId }, version: wo.version });
  expect(new Date(done.completedAt)).toEqual(t.clock.now());
  await a.post(`/workorders/${wo.id}/status`, { status: 'done' });
  const back = (await a.post(`/workorders/${wo.id}/status`, { status: 'in_progress' })).body;
  expect(back).toMatchObject({ status: 'in_progress', completedAt: null, completedBy: null });
  expect((await history(wo.id)).map((h) => [h.verb, h.changes.status])).toEqual([
    ['created', undefined],
    ['status_changed', { from: 'open', to: 'done' }],
    ['status_changed', { from: 'done', to: 'in_progress' }],
  ]);
});

test('each changed field has one entry with its old and new value', async () => {
  const gym = (await a.post('/locations', { name: 'Old gym' })).body;
  const wo = await make({ title: 'One', priority: 'low' });
  await a.patch(`/workorders/${wo.id}`, { version: 1, title: 'Two', priority: 'low', locationId: gym.id, assigneeIds: [limited.userId] });
  expect((await history(wo.id)).at(-1)!.changes).toEqual({
    title: { from: 'One', to: 'Two' },
    locationId: { from: null, to: 'Old gym' },
    assigneeIds: { from: [], to: ['Lee Limited'] },
  });
});

test('dates are checked', async () => {
  const bad = [
    { dueDate: '2026-12-10', startDate: '2026-12-11' },
    { dueDate: '2026-12-10', dueTime: '09:00', startDate: '2026-12-10', startTime: '10:00' },
    { dueTime: '09:00' },
    { dueDate: '2026-02-30' },
    { dueDate: '2026-12-10', dueTime: '25:00' },
  ];
  for (const body of bad) expect((await a.post('/workorders', { title: 'Bad', ...body })).status, JSON.stringify(body)).toBe(422);
  const wo = await make({ title: 'Dates', startDate: '2026-12-10', dueDate: '2026-12-12', dueTime: '08:00' });
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, dueDate: '2026-12-09' })).status).toBe(422);
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, dueDate: null })).body).toMatchObject({ dueDate: null, dueTime: null });
});

test('a stale edit is refused and changes nothing', async () => {
  const wo = await make({ title: 'Original' });
  await a.patch(`/workorders/${wo.id}`, { version: 1, title: 'First save' });
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, title: 'Second save' })).body.error.code).toBe('stale');
  expect((await a.get(`/workorders/${wo.id}`)).body.title).toBe('First save');
});

test('someone with limited visibility sees only work that is theirs, everywhere', async () => {
  const team = (await a.post('/teams', { name: 'Lee’s team', members: [{ userId: limited.userId }] })).body;
  const pic = (await upload(t, a, 'hidden.png', await png())).body;
  const hidden = await make({ title: 'V hidden', dueDate: '2026-12-25', pictures: [pic.id] });
  const assigned = await make({ title: 'V assigned', dueDate: '2026-12-25', assigneeIds: [limited.userId] });
  await make({ title: 'V team', dueDate: '2026-12-25', teamIds: [team.id] });
  await make({ title: 'V own', dueDate: '2026-12-25' }, limited);
  const seen = ['V assigned', 'V own', 'V team'];

  const list = (await limited.get('/workorders?q=V%20&sort=title:asc&limit=100')).body;
  expect(list.items.map((w: any) => w.title)).toEqual(seen);
  expect(list.total).toBe(3);
  expect((await titles('/workorders/calendar?from=2026-12-25&to=2026-12-25', limited)).sort()).toEqual(seen);
  const groups = (await limited.get('/workorders/todo?tab=todo&limit=100')).body.groups;
  expect(groups.flatMap((g: any) => g.items.map((w: any) => w.title))).not.toContain('V hidden');

  expect((await limited.get(`/workorders/${hidden.id}`)).status).toBe(404);
  expect((await limited.patch(`/workorders/${hidden.id}`, { version: 1, title: 'x' })).status).toBe(404);
  expect((await limited.post(`/workorders/${hidden.id}/status`, { status: 'done' })).status).toBe(404);
  expect((await limited.del(`/workorders/${hidden.id}`)).status).toBe(404);
  const bulk = await limited.post('/workorders/bulk', { ids: [hidden.id, assigned.id], change: { status: 'on_hold' } });
  expect(bulk.body.results.map((r: any) => [r.id, r.ok])).toEqual([[hidden.id, false], [assigned.id, true]]);
  expect((await a.get(`/workorders/${hidden.id}`)).body.status).toBe('open');
  expect((await download(t, limited, pic.url)).status).toBe(404);
  expect((await download(t, a, pic.url)).status).toBe(200);
});

test('bulk changes report each one, and a refusal does not undo the others', async () => {
  const one = await make({ title: 'Bulk 1', startDate: '2026-12-20' });
  const two = await make({ title: 'Bulk 2' });
  const due = await a.post('/workorders/bulk', { ids: [one.id, two.id], change: { dueDate: '2026-12-18' } });
  expect(due.body.results).toEqual([{ id: one.id, ok: false, message: expect.any(String) }, { id: two.id, ok: true }]);
  expect((await a.get(`/workorders/${two.id}`)).body.dueDate).toBe('2026-12-18');
  await a.post('/workorders/bulk', { ids: [one.id, two.id], change: { priority: 'medium', assigneeIds: [limited.userId] } });
  expect((await a.get(`/workorders/${one.id}`)).body).toMatchObject({ priority: 'medium', assignees: [{ id: limited.userId }] });
  await a.post('/workorders/bulk', { ids: [one.id, two.id], delete: true });
  expect((await a.get(`/workorders/${one.id}`)).status).toBe(404);
  const ids = Array.from({ length: 101 }, () => crypto.randomUUID());
  expect((await a.post('/workorders/bulk', { ids, delete: true })).status).toBe(422);
});

test('a deactivated assignee is still shown, but cannot be newly assigned', async () => {
  const p = await addMember(t, a.orgId, 'full_user', { name: 'Gone Person' });
  const wo = await make({ title: 'Theirs', assigneeIds: [p.userId] });
  await a.post(`/people/${p.userId}/deactivate`);
  const now = (await a.get(`/workorders/${wo.id}`)).body;
  expect(now.assignees).toEqual([{ id: p.userId, name: 'Gone Person', active: false, avatarUrl: null }]);
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, title: 'Still theirs', assigneeIds: [p.userId] })).status).toBe(200);
  expect((await a.post('/workorders', { title: 'New', assigneeIds: [p.userId] })).body.error.fields.assigneeIds).toBeTruthy();
});

test('the to do groups hold each work order once, in the first group that fits', async () => {
  const org = await makeOrg(t, 'Groups');
  const p = await addMember(t, org.orgId);
  const team = (await org.post('/teams', { name: 'T', members: [{ userId: p.userId }] })).body;
  await make({ title: 'mine and assigned', assigneeIds: [p.userId] }, p);
  await make({ title: 'my team', teamIds: [team.id] }, org);
  await make({ title: 'created by me' }, p);
  await make({ title: 'someone else’s' }, org);
  const finished = await make({ title: 'finished' }, p);
  await p.post(`/workorders/${finished.id}/status`, { status: 'done' });
  const todo = (await p.get('/workorders/todo?tab=todo&sort=title:asc')).body.groups;
  expect(todo.map((g: any) => [g.key, g.total, g.items.map((w: any) => w.title)])).toEqual([
    ['assigned_to_me', 2, ['mine and assigned', 'my team']],
    ['created_by_me', 1, ['created by me']],
    ['all_open', 1, ['someone else’s']],
  ]);
  const done = (await p.get('/workorders/todo?tab=done')).body.groups;
  expect(done.map((g: any) => [g.key, g.total])).toEqual([['done', 1]]);
});

test('filters', async () => {
  const org = await makeOrg(t, 'Filters');
  const site = (await org.post('/locations', { name: 'Site' })).body;
  const room = (await org.post('/locations', { name: 'Room', parentId: site.id })).body;
  const asset = (await org.post('/assets', { name: 'Fan', types: ['HVAC'] })).body;
  await org.post(`/assets/${asset.id}/status`, { status: 'offline', downtimeType: 'planned' });
  const category = (await org.post('/categories', { name: 'Cat' })).body;
  const vendor = (await org.post('/vendors', { name: 'Ven' })).body;
  const match = await make({
    title: 'match', locationId: room.id, assetId: asset.id, categoryIds: [category.id], vendorIds: [vendor.id], assigneeIds: [org.userId],
    priority: 'high', workType: 'preventive', dueDate: '2026-12-01', startDate: '2026-11-30',
  }, org);
  await make({ title: 'other', dueDate: '2027-01-01' }, org);
  const cases: object[] = [
    { field: 'assignedTo', op: 'in', values: [org.userId] },
    { field: 'dueDate', op: 'between', values: ['2026-12-01', '2026-12-31'] },
    { field: 'dueDate', op: 'between', values: ['', '2026-12-01'] },
    { field: 'startDate', op: 'between', values: ['2026-11-30', ''] },
    { field: 'overdue', op: 'in', values: ['yes'] },
    { field: 'location', op: 'in', values: [site.id] },
    { field: 'priority', op: 'in', values: ['high', 'medium'] },
    { field: 'asset', op: 'in', values: [asset.id] },
    { field: 'assetStatus', op: 'in', values: ['offline'] },
    { field: 'assetTypes', op: 'in', values: ['HVAC'] },
    { field: 'status', op: 'not_in', values: ['done'] },
    { field: 'category', op: 'in', values: [category.id] },
    { field: 'vendor', op: 'in', values: [vendor.id] },
    { field: 'workType', op: 'in', values: ['preventive'] },
    { field: 'creator', op: 'in', values: [org.userId] },
  ];
  const both = ['status', 'creator'];
  for (const f of cases) {
    const expected = both.includes((f as any).field) ? ['match', 'other'] : ['match'];
    expect(await titles(`/workorders?sort=title:asc&${q(f)}`, org), JSON.stringify(f)).toEqual(expected);
  }
  await org.post(`/workorders/${match.id}/status`, { status: 'done' });
  expect(await titles(`/workorders?${q({ field: 'completedBy', op: 'in', values: [org.userId] })}`, org)).toEqual(['match']);
  expect(await titles(`/workorders?${q({ field: 'overdue', op: 'in', values: ['yes'] })}`, org)).toEqual([]);
  expect((await org.get(`/workorders?${q({ field: 'dueDate', op: 'between', values: ['soon', ''] })}`)).status).toBe(422);
});

test('sorting by priority and due date, and searching by number', async () => {
  const org = await makeOrg(t, 'Sorting');
  await make({ title: 'low', priority: 'low', dueDate: '2026-12-20' }, org);
  await make({ title: 'high', priority: 'high' }, org);
  await make({ title: 'medium', priority: 'medium', dueDate: '2026-12-20', dueTime: '09:00' }, org);
  expect(await titles('/workorders?sort=priority:desc', org)).toEqual(['high', 'medium', 'low']);
  expect(await titles('/workorders?sort=dueDate:asc', org)).toEqual(['medium', 'low', 'high']);
  expect(await titles('/workorders?q=%232', org)).toEqual(['high']);
});

test('the calendar places work on its due date, or its start date when it has none', async () => {
  const org = await makeOrg(t, 'Calendar');
  await make({ title: 'due', startDate: '2026-11-01', dueDate: '2026-12-31' }, org);
  await make({ title: 'starts', startDate: '2026-12-01' }, org);
  await make({ title: 'outside', dueDate: '2027-01-01' }, org);
  expect((await titles('/workorders/calendar?from=2026-12-01&to=2026-12-31', org)).sort()).toEqual(['due', 'starts']);
  expect((await org.get('/workorders/calendar?from=2026-01-01&to=2026-12-31')).status).toBe(422);
});

test('another organization and people without permission are refused', async () => {
  const wo = await make({ title: 'Ours' });
  expect((await b.get(`/workorders/${wo.id}`)).status).toBe(404);
  expect((await b.patch(`/workorders/${wo.id}`, { version: 1, title: 'x' })).status).toBe(404);
  expect((await b.post(`/workorders/${wo.id}/status`, { status: 'done' })).status).toBe(404);
  expect((await b.del(`/workorders/${wo.id}`)).status).toBe(404);
  expect((await b.post('/workorders/bulk', { ids: [wo.id], delete: true })).body.results[0].ok).toBe(false);
  expect((await b.post('/workorders', { title: 'x', assigneeIds: [a.userId] })).status).toBe(422);
  const requester = await addMember(t, a.orgId, 'requester');
  for (const path of ['/workorders', '/workorders/todo?tab=todo', '/workorders/calendar?from=2026-12-01&to=2026-12-02', `/workorders/${wo.id}`]) {
    expect((await requester.get(path)).status, path).toBe(403);
  }
  expect((await requester.post('/workorders', { title: 'x' })).status).toBe(403);
});

test('a due date filter can be relative to today, in the organization’s time zone', async () => {
  const org = await makeOrg(t, 'Relative');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: (await org.get('/me')).body.organization.timeZone }).format(t.clock.now());
  const plus = (n: number) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
  for (const n of [-1, 0, 7, 8]) await org.post('/workorders', { title: `day ${n}`, dueDate: plus(n) });
  const find = async (values: string[]) => {
    const res = await org.get(`/workorders?sort=dueDate:asc&filter=${encodeURIComponent(JSON.stringify([{ field: 'dueDate', op: 'between', values }]))}`);
    return res.status === 200 ? res.body.items.map((w: any) => w.title) : res.status;
  };
  expect(await find(['today', 'today+7'])).toEqual(['day 0', 'day 7']);
  expect(await find(['', 'today-1'])).toEqual(['day -1']);
  expect(await find(['today+', ''])).toBe(422);
});
