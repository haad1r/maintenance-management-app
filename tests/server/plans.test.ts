import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { workorders } from '../../src/server/db/schema/workorders';
import { runPlans } from '../../src/server/modules/plans/job';
import { addMember, makeOrg, ORIGIN, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let staff: Client;
let boiler: string;
let meter: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const id = () => crypto.randomUUID();
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t);
  staff = await addMember(t, a.orgId, 'full_user', { name: 'Sam Staff' });
});
beforeEach(async () => {
  t.clock.set('2026-12-15T15:00:00Z');
  boiler = ok(await a.post('/assets', { name: 'Boiler' }), 201).id;
  meter = ok(await a.post('/meters', { name: 'Run hours', unit: 'hours', assetId: boiler }), 201).id;
});
afterAll(() => t?.close());

const run = () => runPlans({ db: t.db, clock: t.clock, events: t.app.events, baseUrl: ORIGIN });
/** Noon there. */
const on = async (date: string) => {
  t.clock.set(`${date}T17:00:00Z`);
  await run();
};
const target = (more: object = {}) => ({ id: id(), assetId: boiler, locationId: null, meterId: null, startReading: null, ...more });
const interval = (title: string, time: [number, string] | null, more: object = {}) => ({ id: id(), title, description: '', procedureId: null, time: time && { every: time[0], unit: time[1] }, usage: null, ...more });
const body = (more: object = {}) => ({ name: 'Boiler care', startDate: '2026-12-01', horizonDays: 0, targets: [target()], intervals: [interval('Monthly', [1, 'month'])], ...more });
const make = async (more: object = {}) => ok(await a.post('/plans', body(more)), 201);
const read = async (value: number) => ok(await staff.post(`/meters/${meter}/readings`, { value }), 201);
const work = async (plan: { id: string }, c = a) => ok(await c.get(`/workorders?limit=100&sort=number:asc&filter=${encodeURIComponent(JSON.stringify([{ field: 'plan', op: 'in', values: [plan.id] }]))}`)).items as any[];
const dates = async (plan: { id: string }) => (await work(plan)).map((w) => w.dueDate);
const finish = async (wo: { id: string }) => ok(await staff.post(`/workorders/${wo.id}/status`, { status: 'done' }));
const procedure = async (name: string, label: string) => ok(await a.post('/procedures', { name, publish: true, items: [{ id: 'q', type: 'checkbox', label }] }), 201);

test('work is made ahead of time, once however often it looks', async () => {
  const category = ok(await a.post('/categories', { name: 'Preventive', icon: 'tag', colour: 'blue' }), 201).id;
  const plan = await make({ horizonDays: 60, startDaysBefore: 5, priority: 'medium', estimatedMinutes: 30, assigneeIds: [staff.userId], categoryIds: [category], description: 'Wear gloves.', intervals: [interval('Monthly', [1, 'month'], { description: 'Look inside.' })] });
  expect(plan).toMatchObject({ active: true, mode: 'fixed', targets: [{ asset: { name: 'Boiler' } }] });
  expect(plan.upcoming.slice(0, 2)).toMatchObject([{ date: '2027-03-01' }, { date: '2027-04-01' }]);
  const made = await work(plan);
  expect(made.map((w) => [w.dueDate, w.startDate])).toEqual([['2027-01-01', '2026-12-27'], ['2027-02-01', '2027-01-27']]);
  expect(made[0]).toMatchObject({ title: 'Boiler care: Monthly', description: 'Wear gloves.\n\nLook inside.', workType: 'preventive', priority: 'medium', estimatedMinutes: 30, asset: { id: boiler }, assignees: [{ id: staff.userId }], categories: [{ id: category }], createdBy: null, recurrence: null, plan: { id: plan.id, name: 'Boiler care', deleted: false } });
  await run();
  await run();
  await on('2026-12-30');
  expect(await dates(plan)).toEqual(['2027-01-01', '2027-02-01']);
  await on('2026-12-31');
  expect(await dates(plan)).toEqual(['2027-01-01', '2027-02-01', '2027-03-01']);
});

test('what falls on one day is one work order with every set of questions', async () => {
  const [monthly, yearly] = [await procedure('Monthly check', 'Filter clean'), await procedure('Yearly check', 'Burner tested')];
  const plan = await make({ intervals: [interval('Monthly', [1, 'month'], { procedureId: monthly.id, description: 'Quick look.' }), interval('Quarterly', [3, 'month']), interval('Yearly', [1, 'year'], { procedureId: yearly.id })] });
  await on('2027-01-01');
  await on('2027-12-01');
  const made = await work(plan);
  expect(made[0]).toMatchObject({ title: 'Boiler care: Monthly', procedure: { id: monthly.id } });
  const all = made.at(-1)!;
  expect(all).toMatchObject({ dueDate: '2027-12-01', title: 'Boiler care: Monthly, Quarterly, Yearly', description: 'Monthly\nQuick look.', procedure: { name: 'Monthly, Yearly' } });
  const filled = ok(await a.get(`/workorders/${all.id}/procedure`));
  expect(filled.items.map((i: any) => [i.type, i.label])).toEqual([['procedure', 'Monthly'], ['checkbox', 'Filter clean'], ['procedure', 'Yearly'], ['checkbox', 'Burner tested']]);
  // It is not a procedure of the library.
  expect(ok(await a.get('/procedures')).items.map((p: any) => p.name).sort()).toEqual(['Monthly check', 'Yearly check']);
  expect((await a.get(`/procedures/${all.procedure.id}`)).status).toBe(404);
  // The work order can be edited with it, and answered.
  ok(await a.patch(`/workorders/${all.id}`, { version: all.version, title: 'Big service', procedureId: all.procedure.id }));
  ok(await staff.put(`/workorders/${all.id}/procedure/answers/${filled.items[1].id}`, { value: true }));
});

test('after weeks without looking, only the latest missed one is made', async () => {
  const plan = await make({ startDate: '2026-12-02', intervals: [interval('Weekly', [1, 'week'])] });
  await on('2027-01-07');
  expect(await dates(plan)).toEqual(['2027-01-06']);
  await on('2027-01-13');
  expect(await dates(plan)).toEqual(['2027-01-06', '2027-01-13']);
});

test('a start long ago makes nothing overdue', async () => {
  expect(await dates(await make({ startDate: '2019-03-20', intervals: [interval('Monthly', [1, 'month'])], horizonDays: 7 }))).toEqual(['2026-12-20']);
});

test('when counting from the last time, finishing late moves everything along, once', async () => {
  const plan = await make({ mode: 'floating', horizonDays: 100, startDate: '2026-12-15', intervals: [interval('Monthly', [1, 'month']), interval('Quarterly', [3, 'month'])] });
  // One at a time.
  expect(await dates(plan)).toEqual(['2027-01-15']);
  t.clock.set('2027-01-19T17:00:00Z');
  const [first] = await work(plan);
  await finish(first);
  expect(await dates(plan)).toEqual(['2027-01-15', '2027-02-19']);
  ok(await staff.post(`/workorders/${first.id}/status`, { status: 'open' }));
  t.clock.set('2027-01-25T17:00:00Z');
  await finish(first);
  await run();
  expect(await dates(plan)).toEqual(['2027-01-15', '2027-02-19']);
  t.clock.set('2027-02-19T17:00:00Z');
  await finish((await work(plan))[1]);
  const last = (await work(plan)).at(-1)!;
  expect(last).toMatchObject({ dueDate: '2027-03-19', title: 'Boiler care: Monthly, Quarterly' });
});

test('usage makes one, however far it went past, and the next multiple the next', async () => {
  await read(100);
  const plan = await make({ targets: [target({ meterId: meter, startReading: 0 })], intervals: [interval('Every 250 hours', null, { usage: 250 })] });
  expect(plan.usage).toMatchObject([{ at: 250 }]);
  await read(240);
  expect(await dates(plan)).toEqual([]);
  await read(1300);
  await run();
  expect((await work(plan)).map((w) => [w.dueDate, w.description])).toEqual([['2026-12-15', 'Run hours: 1,300 hours']]);
  await finish((await work(plan))[0]);
  await read(1499);
  expect(await dates(plan)).toHaveLength(1);
  await read(1500);
  expect(await dates(plan)).toHaveLength(2);
});

test('correcting a reading neither makes a second nor loses count', async () => {
  const plan = await make({ targets: [target({ meterId: meter, startReading: 0 })], intervals: [interval('Every 250 hours', null, { usage: 250 })] });
  const r = await read(2600);
  ok(await staff.patch(`/meters/${meter}/readings/${r.id}`, { value: 260 }));
  expect(await dates(plan)).toHaveLength(1);
  ok(await staff.del(`/meters/${meter}/readings/${r.id}`));
  await read(251);
  expect(await dates(plan)).toHaveLength(1);
  await finish((await work(plan))[0]);
  await read(499);
  expect(await dates(plan)).toHaveLength(1);
  await read(500);
  expect(await dates(plan)).toHaveLength(2);
});

test('whichever comes first: the date', async () => {
  await read(0);
  const plan = await make({ startDate: '2026-12-15', targets: [target({ meterId: meter })], intervals: [interval('Oil', [1, 'month'], { usage: 250 })] });
  await read(200);
  await on('2027-01-15');
  expect(await dates(plan)).toEqual(['2027-01-15']);
  await finish((await work(plan))[0]);
  // Usage counts again from when it was done.
  await read(449);
  expect(await dates(plan)).toHaveLength(1);
  await read(450);
  expect(await dates(plan)).toHaveLength(2);
});

test('whichever comes first: the usage, which also brings work already made forward', async () => {
  await read(0);
  const plan = await make({ startDate: '2026-12-15', horizonDays: 40, startDaysBefore: 2, targets: [target({ meterId: meter })], intervals: [interval('Oil', [1, 'month'], { usage: 250 })] });
  expect(await dates(plan)).toEqual(['2027-01-15']);
  t.clock.set('2026-12-20T17:00:00Z');
  await read(250);
  const [wo, ...others] = await work(plan);
  expect(others).toEqual([]);
  expect(wo).toMatchObject({ dueDate: '2026-12-20', startDate: '2026-12-20', version: 2 });
  await finish(wo);
  expect(await dates(plan)).toEqual(['2026-12-20', '2027-01-20']);
});

test('what is gone is passed over, and the rest goes on', async () => {
  const leaver = await addMember(t, a.orgId);
  const asked = await procedure('Short-lived', 'Still asked');
  const second = ok(await a.post('/assets', { name: 'Pump' }), 201);
  const hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  const plan = await make({ targets: [target(), target({ assetId: second.id }), target({ assetId: null, locationId: hall })], assigneeIds: [leaver.userId, staff.userId], intervals: [interval('Monthly', [1, 'month'], { procedureId: asked.id })] });
  ok(await a.del(`/assets/${second.id}`));
  ok(await a.post(`/people/${leaver.userId}/deactivate`));
  ok(await a.del(`/procedures/${asked.id}`));
  await on('2027-01-01');
  const made = await work(plan);
  expect(made.map((w) => [w.asset?.name ?? null, w.location?.name ?? null])).toEqual([['Boiler', null], [null, 'Hall']]);
  expect(made[0]).toMatchObject({ assignees: [{ id: staff.userId }], procedure: { name: 'Short-lived', deleted: true } });
  expect(ok(await a.get(`/workorders/${made[0].id}/procedure`)).items).toMatchObject([{ label: 'Still asked' }]);
});

test('a pause makes nothing, and what fell within it is not caught up', async () => {
  const plan = await make({ startDate: '2026-12-02', intervals: [interval('Weekly', [1, 'week'])] });
  ok(await a.patch(`/plans/${plan.id}`, { version: plan.version, active: false }));
  await on('2027-01-10');
  expect(await dates(plan)).toEqual([]);
  const now = ok(await a.get(`/plans/${plan.id}`));
  ok(await a.patch(`/plans/${plan.id}`, { version: now.version, active: true }));
  expect(await dates(plan)).toEqual([]);
  await on('2027-01-13');
  expect(await dates(plan)).toEqual(['2027-01-13']);
});

test('a changed schedule takes back what nobody touched and is not due yet', async () => {
  const plan = await make({ horizonDays: 100, startDate: '2026-11-15' });
  const [today, next, later] = await work(plan);
  expect(await dates(plan)).toEqual(['2026-12-15', '2027-01-15', '2027-02-15', '2027-03-15']);
  ok(await staff.post(`/workorders/${later.id}/comments`, { body: 'Parts are ordered.' }), 201);
  // Other changes leave the work alone.
  let now = ok(await a.patch(`/plans/${plan.id}`, { version: plan.version, name: 'Boiler service', intervals: [{ ...plan.intervals[0], procedureId: null, title: 'Every month' }] }));
  expect(await work(plan)).toHaveLength(4);
  now = ok(await a.patch(`/plans/${plan.id}`, { version: now.version, startDate: '2026-11-20' }));
  const after = await work(plan);
  expect(after.map((w) => w.id)).toEqual(expect.arrayContaining([today.id, later.id]));
  expect(after.map((w) => w.id)).not.toContain(next.id);
  expect(after.map((w) => w.dueDate).sort()).toEqual(['2026-12-15', '2026-12-20', '2027-01-20', '2027-02-15', '2027-02-20', '2027-03-20']);
  // And back again makes none twice.
  await finish(today);
  now = ok(await a.patch(`/plans/${plan.id}`, { version: now.version, startDate: '2026-11-15' }));
  expect(await dates(plan)).toEqual(expect.arrayContaining(['2026-12-15', '2027-01-15', '2027-02-15', '2027-03-15']));
  expect(await work(plan)).toHaveLength(4);
  ok(await a.del(`/plans/${plan.id}`));
  expect((await work(plan)).map((w) => w.id).sort()).toEqual([today.id, later.id].sort());
  await on('2027-06-01');
  expect(await work(plan)).toHaveLength(2);
});

test('adding a set of tasks does not lose the hours already counted', async () => {
  await read(0);
  const plan = await make({ targets: [target({ meterId: meter })], intervals: [interval('Oil', null, { usage: 250 })] });
  await read(200);
  ok(await a.patch(`/plans/${plan.id}`, { version: plan.version, intervals: [...plan.intervals.map(({ procedure: _, ...i }: any) => ({ ...i, procedureId: null })), interval('Yearly', [1, 'year'])] }));
  await read(250);
  expect(await work(plan)).toHaveLength(1);
});

test('deleting a made work order does not bring it back', async () => {
  const plan = await make({ mode: 'floating', horizonDays: 40 });
  ok(await a.del(`/workorders/${(await work(plan))[0].id}`));
  await run();
  expect(await dates(plan)).toEqual([]);
  await on('2027-01-10');
  expect(await dates(plan)).toEqual(['2027-02-01']);
});

test('input is checked', async () => {
  const bad = async (more: object, field: string) => {
    const res = await a.post('/plans', body(more));
    expect(res.status, field).toBe(422);
    expect(Object.keys(res.body.error.fields)).toContain(field);
  };
  await bad({ targets: [] }, 'targets');
  await bad({ intervals: [] }, 'intervals');
  await bad({ targets: [target({ assetId: null })] }, 'targets.0.assetId');
  await bad({ intervals: [interval('X', null)] }, 'intervals.0.time');
  await bad({ intervals: [interval('X', null, { usage: 5 })] }, 'targets.0.meterId');
  await bad({ horizonDays: 365, intervals: [interval('X', [1, 'day'])] }, 'horizonDays');
  await bad({ horizonDays: 366 }, 'horizonDays');
  const draft = ok(await a.post('/procedures', { name: 'Draft' }), 201);
  await bad({ intervals: [interval('X', [1, 'day'], { procedureId: draft.id })] }, 'intervals.0.procedureId');
  const other = await makeOrg(t, 'Other');
  const theirs = ok(await other.post('/assets', { name: 'X' }), 201).id;
  await bad({ targets: [target({ assetId: theirs })] }, 'targets.0.assetId');
  expect((await other.get('/plans')).body.total).toBe(0);
  // What was saved stays right when only a part is changed.
  const plan = await make();
  expect((await a.patch(`/plans/${plan.id}`, { version: plan.version, intervals: [interval('X', null, { usage: 5 })] })).body.error.fields).toHaveProperty(['targets.0.meterId']);
});

test('limited people see only plan work that is theirs, and plans need their own permission', async () => {
  const limited = await addMember(t, a.orgId, 'full_user');
  const person = ok(await a.get('/people?limit=100')).items.find((p: any) => p.id === limited.userId);
  ok(await a.patch(`/people/${limited.userId}`, { version: person.version, visibility: 'limited' }));
  const [theirs, other] = [await make({ startDate: '2026-11-15', assigneeIds: [limited.userId] }), await make({ startDate: '2026-11-15' })];
  expect(await work(theirs, limited)).toHaveLength(1);
  expect(await work(other, limited)).toHaveLength(0);
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.get('/plans')).status).toBe(403);
  expect(ok(await a.get(`/plans?filter=${encodeURIComponent(JSON.stringify([{ field: 'asset', op: 'in', values: [boiler] }]))}`)).total).toBe(2);
});

test('one plan that fails does not hold up the others', async () => {
  const [broken, fine] = [await make(), await make()];
  // Not possible through the app.
  const { plans } = await import('../../src/server/db/schema/plans');
  await t.db.update(plans).set({ startDaysBefore: 5, state: { x: null } as never, intervals: [null] as never }).where(eq(plans.id, broken.id));
  const said = console.error;
  console.error = () => {};
  await on('2027-01-01').finally(() => void (console.error = said));
  expect(await t.db.$count(workorders, eq(workorders.planId, fine.id))).toBe(1);
});

const ref = (i: any) => ({ id: i.id, title: i.title, description: i.description, procedureId: null, time: i.time, usage: i.usage });
const change = async (plan: any, more: object) => ok(await a.patch(`/plans/${plan.id}`, { version: ok(await a.get(`/plans/${plan.id}`)).version, ...more }));
const openDates = async (plan: { id: string }) => (await work(plan)).filter((w) => w.status !== 'done').map((w) => [w.title.split(': ')[1], w.dueDate]);

test('adding a usage to tasks by date leaves out none of the next dates', async () => {
  const plan = await make({ startDate: '2026-12-15', horizonDays: 100, targets: [target({ meterId: meter, startReading: 0 })] });
  expect(await dates(plan)).toEqual(['2027-01-15', '2027-02-15', '2027-03-15']);
  await change(plan, { intervals: [{ ...ref(plan.intervals[0]), usage: 250 }] });
  expect(await dates(plan)).toEqual(['2027-01-15']);
});

test('changing how often counts from the last time it was done', async () => {
  const byHours = await make({ targets: [target({ meterId: meter, startReading: 0 })], intervals: [interval('Oil', null, { usage: 250 })] });
  await read(2500);
  await finish((await work(byHours))[0]);
  await read(2600);
  await change(byHours, { intervals: [{ ...ref(byHours.intervals[0]), usage: 300 }] });
  expect(await work(byHours)).toHaveLength(1);
  expect(ok(await a.get(`/plans/${byHours.id}`)).usage).toMatchObject([{ at: 2800 }]);

  t.clock.set('2027-01-01T17:00:00Z');
  const floating = await make({ mode: 'floating', startDate: '2027-01-01', intervals: [interval('Check', [3, 'month'])] });
  await on('2027-04-01');
  t.clock.set('2027-06-20T16:00:00Z');
  await finish((await work(floating))[0]);
  t.clock.set('2027-06-25T16:00:00Z');
  await change(floating, { intervals: [{ ...ref(floating.intervals[0]), time: { every: 6, unit: 'month' } }] });
  expect(ok(await a.get(`/plans/${floating.id}`)).upcoming[0]).toMatchObject({ date: '2027-12-20' });
});

test('changing a plan while its work is late does not push the next one further', async () => {
  const plan = await make({ mode: 'floating', startDate: '2026-12-15' });
  await on('2027-01-15');
  t.clock.set('2027-02-25T17:00:00Z');
  await change(plan, { intervals: [ref(plan.intervals[0]), interval('Yearly', [1, 'year'])] });
  await finish((await work(plan))[0]);
  expect(ok(await a.get(`/plans/${plan.id}`)).upcoming[0]).toMatchObject({ date: '2027-03-25' });
});

test('work that someone added sub-work to counts as touched', async () => {
  const plan = await make({ startDate: '2026-12-15', horizonDays: 40 });
  const [wo] = await work(plan);
  const sub = ok(await staff.post('/workorders', { title: 'Order gaskets', parentId: wo.id }), 201);
  await change(plan, { startDate: '2026-12-20' });
  ok(await a.del(`/plans/${plan.id}`));
  expect((await work(plan)).map((w) => w.id)).toEqual([wo.id]);
  ok(await a.get(`/workorders/${sub.id}`));
});

test('when counting from the last time, work by usage does not move what goes by date', async () => {
  const plan = await make({ mode: 'floating', startDate: '2026-12-15', targets: [target({ meterId: meter, startReading: 0 })], intervals: [interval('Oil', [2, 'month'], { usage: 250 }), interval('Yearly', [1, 'year'])] });
  await read(250);
  expect(await openDates(plan)).toEqual([['Oil', '2026-12-15']]);
  t.clock.set('2026-12-25T17:00:00Z');
  await finish((await work(plan))[0]);
  const next = async () => ok(await a.get(`/plans/${plan.id}`)).upcoming.filter((u: any) => u.date === '2027-12-15' || u.date === '2027-02-25').length;
  expect(await next()).toBe(2);
  // Made ahead by date, then brought forward by usage.
  await change(plan, { horizonDays: 70 });
  expect(await openDates(plan)).toEqual([['Oil', '2027-02-25']]);
  t.clock.set('2027-01-10T17:00:00Z');
  await read(520);
  expect(await openDates(plan)).toEqual([['Oil', '2027-01-10']]);
  await finish((await work(plan))[1]);
  expect(await openDates(plan)).toEqual([['Oil', '2027-03-10']]);
  expect(ok(await a.get(`/plans/${plan.id}`)).upcoming).toContainEqual(expect.objectContaining({ date: '2027-12-15' }));
});

test('work by usage does not wait for other work that is open', async () => {
  const plan = await make({ mode: 'floating', startDate: '2026-12-15', targets: [target({ meterId: meter, startReading: 0 })], intervals: [interval('Oil', null, { usage: 250 }), interval('Monthly', [1, 'month'])] });
  await on('2027-01-15');
  t.clock.set('2027-02-20T17:00:00Z');
  await read(260);
  await run();
  expect(await openDates(plan)).toEqual([['Monthly', '2027-01-15'], ['Oil', '2027-02-20']]);
});

test('a plan that is at the most it may make can still be paused and renamed', async () => {
  const plan = await make({ startDate: '2026-12-15', horizonDays: 60, intervals: [interval('Daily', [1, 'day'])] });
  t.clock.set('2026-12-16T17:00:00Z');
  await change(plan, { name: 'Every day', horizonDays: 60, startDate: '2026-12-15' });
  await change(plan, { active: false });
  expect((await a.patch(`/plans/${plan.id}`, { version: plan.version + 2, horizonDays: 70 })).status).toBe(422);
});
