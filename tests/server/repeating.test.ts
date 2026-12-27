import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { addDays } from '../../src/shared/recurrence';
import { workorders } from '../../src/server/db/schema/workorders';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { png, upload } from '../helpers/files';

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

const DAILY = { kind: 'daily', every: 1 };
const make = async (body: Record<string, unknown>, c = a) => {
  const res = await c.post('/workorders', { title: 'Check the boiler', dueDate: '2026-12-15', recurrence: DAILY, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const finish = (id: string, c = a) => c.post(`/workorders/${id}/status`, { status: 'done' });
const get = async (id: string, c = a) => (await c.get(`/workorders/${id}`)).body;
const after = (id: string) => t.db.select().from(workorders).where(eq(workorders.previousId, id));

test('finishing repeating work creates the next one with the same details', async () => {
  const gone = await addMember(t, a.orgId);
  const stays = await addMember(t, a.orgId);
  const category = (await a.post('/categories', { name: 'Heating' })).body;
  const vendor = (await a.post('/vendors', { name: 'Boilers Inc' })).body;
  const team = (await a.post('/teams', { name: 'Heat' })).body;
  const location = (await a.post('/locations', { name: 'Boiler room' })).body;
  const picture = (await upload(t, a, 'p.png', await png())).body;
  const wo = await make({
    description: 'Look at the gauge', priority: 'high', workType: 'preventive', locationId: location.id, estimatedMinutes: 20, dueTime: '17:00',
    startDate: '2026-12-13', startTime: '08:00', assigneeIds: [gone.userId, stays.userId], teamIds: [team.id], categoryIds: [category.id], vendorIds: [vendor.id], pictures: [picture.id],
    recurrence: { kind: 'weekly', every: 1, weekdays: [2] },
  });
  await a.post(`/workorders/${wo.id}/comments`, { body: 'Gauge is low' });
  await a.post(`/people/${gone.userId}/deactivate`);
  const done = (await finish(wo.id, stays)).body;
  expect(done).toMatchObject({ status: 'done', next: { number: wo.number + 1 } });
  const next = await get(done.next.id);
  expect(next).toMatchObject({
    title: 'Check the boiler', description: 'Look at the gauge', status: 'open', priority: 'high', workType: 'preventive', location: { name: 'Boiler room' }, estimatedMinutes: 20,
    dueDate: '2026-12-22', dueTime: '17:00', startDate: '2026-12-20', startTime: '08:00', recurrence: { kind: 'weekly', every: 1, weekdays: [2] },
    assignees: [{ id: stays.userId }], teams: [{ name: 'Heat' }], categories: [{ name: 'Heating' }], vendors: [{ name: 'Boilers Inc' }],
    createdBy: { id: a.userId }, completedAt: null, completedBy: null, next: null,
  });
  expect(next.assignees).toHaveLength(1);
  expect(next.pictures.map((p: any) => p.id)).toEqual([picture.id]);
  const feed = (await a.get(`/workorders/${next.id}/feed`)).body.items;
  expect(feed.map((e: any) => e.verb ?? e.kind)).toEqual(['repeated']);
  expect(feed[0].changes).toEqual({ previous: { from: null, to: wo.number } });
});

test('only one follows, however often or at once it is finished', async () => {
  const wo = await make({});
  await finish(wo.id);
  await a.post(`/workorders/${wo.id}/status`, { status: 'open' });
  await finish(wo.id);
  expect(await after(wo.id)).toHaveLength(1);

  const second = await addMember(t, a.orgId);
  const busy = await make({});
  await Promise.all([finish(busy.id), finish(busy.id, second), finish(busy.id)]);
  expect(await after(busy.id)).toHaveLength(1);
});

test('finishing in bulk also creates the next one, and plain work has none', async () => {
  const [x, plain] = [await make({}), await make({ recurrence: null })];
  await a.post('/workorders/bulk', { ids: [x.id, plain.id], change: { status: 'done' } });
  expect(await after(x.id)).toHaveLength(1);
  expect(await after(plain.id)).toHaveLength(0);
});

test('work finished late is next due from today, in the time zone of the organization', async () => {
  const wo = await make({ dueDate: '2026-12-05' });
  t.clock.set('2026-12-16T03:00:00Z'); // still the 15th in New York
  expect((await after((await finish(wo.id)).body.id))[0]!.dueDate).toBe('2026-12-15');
});

test('someone who may finish work but not create it still keeps the repeats going', async () => {
  const role = (await a.post('/roles', { name: 'Does work', permissions: ['workorder.view', 'workorder.change_status'] })).body;
  const worker = await addMember(t, a.orgId);
  await a.patch(`/people/${worker.userId}`, { version: 1, roleId: role.id });
  const wo = await make({ assigneeIds: [worker.userId] });
  expect((await finish(wo.id, worker)).body.next.number).toBeGreaterThan(wo.number);
  expect((await after(wo.id))[0]!.createdBy).toBe(a.userId);
});

test('a limited person is not shown a next one they cannot open', async () => {
  const other = await addMember(t, a.orgId);
  const wo = await make({ assigneeIds: [limited.userId] });
  await finish(wo.id);
  const next = (await after(wo.id))[0]!;
  expect((await get(wo.id, limited)).next).toMatchObject({ id: next.id });
  await a.patch(`/workorders/${next.id}`, { version: 1, assigneeIds: [other.userId] });
  expect((await get(wo.id, limited)).next).toBeNull();
});

test('repeating work always has a due date', async () => {
  const refused = await a.post('/workorders', { title: 'x', recurrence: DAILY });
  expect(refused.status).toBe(422);
  expect(refused.body.error.fields).toHaveProperty('dueDate');
  const wo = await make({});
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, dueDate: null })).status).toBe(422);
  const bulk = await a.post('/workorders/bulk', { ids: [wo.id], change: { dueDate: null } });
  expect(bulk.body.results[0]).toMatchObject({ ok: false, message: 'Repeating work needs a due date.' });
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, dueDate: null, recurrence: null })).body).toMatchObject({ dueDate: null, recurrence: null });
});

test('impossible patterns are refused', async () => {
  const bad = [{ kind: 'weekly', every: 1, weekdays: [] }, { kind: 'daily', every: 0 }, { kind: 'monthly_date', every: 1, day: 32 }, { kind: 'yearly', every: 1, month: 13, day: 1 }, { kind: 'hourly', every: 1 }];
  for (const recurrence of bad) expect((await a.post('/workorders', { title: 'x', dueDate: '2026-12-15', recurrence })).status).toBe(422);
});

test('moving one date leaves the pattern alone, wherever it is moved', async () => {
  const followed = async (wo: any, dates: string[], how: (date: string, version: number) => Promise<unknown>) => {
    let version = 1;
    for (const d of dates) await how(d, version++);
    expect((await get(wo.id)).recurrence).toEqual(wo.recurrence);
    const { future } = (await a.get(`/workorders/calendar?from=${dates.at(-1)}&to=${addDays(dates.at(-1)!, 40)}`)).body;
    const [next] = (await finish(wo.id), await after(wo.id));
    expect(future.filter((f: any) => f.id === wo.id)[0].dueDate).toBe(next!.dueDate);
    return next!.dueDate;
  };
  const patch = (id: string) => (dueDate: string, version: number) => a.patch(`/workorders/${id}`, { version, dueDate });
  const bulk = (id: string) => (dueDate: string) => a.post('/workorders/bulk', { ids: [id], change: { dueDate } });
  const last = await make({ dueDate: '2027-02-28', recurrence: { kind: 'monthly_date', every: 1, day: 31 } });
  expect(await followed(last, ['2027-02-27', '2027-02-28'], patch(last.id))).toBe('2027-03-31');
  // A Friday check that is done on a Saturday, or a Thursday, once. 2027-01-08 is a Friday.
  const friday = { dueDate: '2027-01-08', recurrence: { kind: 'weekly', every: 1, weekdays: [5] } };
  const later = await make(friday);
  expect(await followed(later, ['2027-01-09'], bulk(later.id))).toBe('2027-01-15');
  const earlier = await make(friday);
  expect(await followed(earlier, ['2027-01-07'], patch(earlier.id))).toBe('2027-01-15');
  const spilled = await make({ dueDate: '2027-01-31', recurrence: { kind: 'monthly_date', every: 1, day: 31 } });
  expect(await followed(spilled, ['2027-02-02'], patch(spilled.id))).toBe('2027-02-28');
  const every2 = await make({ dueDate: '2027-01-10', recurrence: { kind: 'daily', every: 10 } });
  expect(await followed(every2, ['2027-01-12'], patch(every2.id))).toBe('2027-01-20');
});

test('a new pattern starts from the date it was chosen with', async () => {
  const wo = await make({ dueDate: '2027-01-08', recurrence: { kind: 'weekly', every: 1, weekdays: [5] } });
  await a.patch(`/workorders/${wo.id}`, { version: 1, dueDate: '2027-01-12' });
  await a.patch(`/workorders/${wo.id}`, { version: 2, recurrence: { kind: 'daily', every: 3 } });
  await finish(wo.id);
  expect((await after(wo.id))[0]!.dueDate).toBe('2027-01-15');
});

test('saving the same pattern is not a change', async () => {
  const recurrence = { kind: 'monthly_date', every: 1, day: 15 };
  const wo = await make({ recurrence });
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, recurrence })).body.version).toBe(1);
  expect((await a.patch(`/workorders/${wo.id}`, { version: 1, dueDate: '2026-12-14' })).body.recurrence).toEqual(recurrence);
  expect((await a.patch(`/workorders/${wo.id}`, { version: 2, dueDate: '2026-12-18', recurrence })).body.recurrence).toEqual(recurrence);
});

test('the calendar shows future repeats to those who may see the work', async () => {
  const org = await makeOrg(t, 'Calendar');
  const reader = await addMember(t, org.orgId, 'full_user', { visibility: 'limited' });
  const late = await make({ title: 'Late', dueDate: '2026-12-10', priority: 'high' }, org);
  const finished = await make({ title: 'Finished', recurrence: { kind: 'weekly', every: 1, weekdays: [2] } }, org);
  await finish(finished.id, org);
  await make({ title: 'Once', recurrence: null }, org);
  const ask = async (c: Client, extra = '') => (await c.get(`/workorders/calendar?from=2026-12-13&to=2026-12-31${extra}`)).body;
  const { future } = await ask(org);
  const datesOf = (title: string) => future.filter((f: any) => f.title === title).map((f: any) => f.dueDate);
  expect(datesOf('Late')).toEqual(Array.from({ length: 17 }, (_, i) => `2026-12-${15 + i}`));
  expect(datesOf('Finished')).toEqual(['2026-12-29']);
  expect(future.find((f: any) => f.title === 'Late')).toEqual({ id: late.id, number: late.number, title: 'Late', priority: 'high', dueDate: '2026-12-15', dueTime: null });
  expect(new Set(future.map((f: any) => f.title))).toEqual(new Set(['Late', 'Finished']));
  expect((await ask(reader)).future).toEqual([]);
  const low = encodeURIComponent(JSON.stringify([{ field: 'priority', op: 'in', values: ['low'] }]));
  expect((await ask(org, `&filter=${low}`)).future).toEqual([]);
});

test('work can be filtered by how it repeats', async () => {
  const org = await makeOrg(t, 'Filters');
  await make({ title: 'Daily' }, org);
  await make({ title: 'Never', recurrence: null }, org);
  const ask = async (op: string, values?: string[]) =>
    (await org.get(`/workorders?filter=${encodeURIComponent(JSON.stringify([{ field: 'recurrence', op, values }]))}`)).body.items?.map((w: any) => w.title);
  expect(await ask('in', ['daily', 'weekly'])).toEqual(['Daily']);
  expect(await ask('in', ['none'])).toEqual(['Never']);
  expect(await ask('not_in', ['none'])).toEqual(['Daily']);
  expect((await org.get(`/workorders?filter=${encodeURIComponent(JSON.stringify([{ field: 'recurrence', op: 'in', values: ['hourly'] }]))}`)).status).toBe(422);
});

