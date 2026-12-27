import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, Client, makeOrg, testApp, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
let pat: Client;
let lee: Client;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
beforeAll(async () => {
  t = await testApp();
  // A Tuesday.
  t.clock.set('2026-12-15T15:00:00Z');
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
  pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  lee = await addMember(t, a.orgId, 'full_user', { name: 'Lee', visibility: 'limited' });
});
afterAll(() => t?.close());

const work = async (more: object) => ok(await a.post('/workorders', { title: 'Work', ...more }), 201);
const week = async (query = 'on=2026-12-17', by = a) => ok(await by.get(`/workorders/workload?${query}`));
const rowOf = (page: any, who: Client) => page.people.find((p: any) => p.person.id === who.userId);
const planned = (row: any) => row.days.map((d: any) => d.plannedMinutes);
const filtered = (field: string, value: string) => `&filter=${encodeURIComponent(JSON.stringify([{ field, op: 'in', values: [value] }]))}`;

test('a rotation is for a set of people, who can have only one', async () => {
  const body = { name: 'Nights', startDate: '2026-12-14', minutes: [600, 0], memberIds: [pat.userId] };
  expect((await pat.post('/rotations', body)).status).toBe(403);
  const nights = ok(await a.post('/rotations', body), 201);
  expect(nights).toMatchObject({ name: 'Nights', minutes: [600, 0], members: [{ name: 'Pat' }] });
  expect((await a.post('/rotations', { ...body, name: 'nights' })).status).toBe(422);
  expect((await a.post('/rotations', { ...body, name: 'None', minutes: [0, 0] })).status).toBe(422);
  expect((await a.post('/rotations', { ...body, name: 'Theirs', memberIds: [b.userId] })).status).toBe(422);
  expect((await b.patch(`/rotations/${nights.id}`, { version: 1, name: 'x' })).status).toBe(404);
  expect((await b.del(`/rotations/${nights.id}`)).status).toBe(404);
  expect(rowOf(await week(), pat).days.map((d: any) => d.capacityMinutes)).toEqual([600, 0, 600, 0, 600, 0, 600]);

  const days = ok(await a.post('/rotations', { ...body, name: 'Days', minutes: [60] }), 201);
  expect((await a.get('/rotations')).body.items.map((r: any) => [r.name, r.members.length])).toEqual([['Days', 1], ['Nights', 0]]);
  ok(await a.patch(`/rotations/${days.id}`, { version: 1, minutes: [120] }));
  expect((await a.patch(`/rotations/${days.id}`, { version: 1, minutes: [5] })).status).toBe(409);
  expect(rowOf(await week(), pat).days[6].capacityMinutes).toBe(120);
  ok(await a.del(`/rotations/${days.id}`));
  expect(rowOf(await week(), pat).days.map((d: any) => d.capacityMinutes)).toEqual([480, 480, 480, 480, 480, 0, 0]);
});

test('the week shows what is planned for each person, whichever day is asked for', async () => {
  const both = await work({ title: 'Shared', estimatedMinutes: 101, dueDate: '2026-12-16', assigneeIds: [a.userId, pat.userId] });
  // Two working days of it are this week, two in the next.
  await work({ title: 'Long', estimatedMinutes: 400, startDate: '2026-12-17', dueDate: '2026-12-22', assigneeIds: [pat.userId] });
  const unknown = await work({ title: 'No estimate', dueDate: '2026-12-20', assigneeIds: [pat.userId] });
  const page = await week('on=2026-12-20');
  expect([page.from, page.to]).toEqual(['2026-12-14', '2026-12-20']);
  const [mine, theirs] = [rowOf(page, a), rowOf(page, pat)];
  expect(planned(mine)[2] + planned(theirs)[2]).toBe(101);
  expect(planned(theirs).slice(3)).toEqual([100, 100, 0, 0]);
  expect(theirs.days[6].work).toEqual([{ id: unknown.id, minutes: 0 }]);
  expect(page.work.find((w: any) => w.id === both.id).title).toBe('Shared');
  expect(page.counts.open).toBe(3);
  expect(planned(rowOf(await week('on=2026-12-21'), pat)).slice(0, 3)).toEqual([100, 100, 0]);
  // Their shares stay the same when only one of them is shown.
  const one = await week(`on=2026-12-16&people=${pat.userId}`);
  expect(one.people).toHaveLength(1);
  expect(planned(one.people[0])).toEqual(planned(theirs));
});

test('filters and the search narrow the work, not the people', async () => {
  const page = await week('on=2026-12-16&q=shared');
  expect(page.work.map((w: any) => w.title)).toEqual(['Shared']);
  expect(page.people).toHaveLength(3);
  expect((await week(`on=2026-12-16${filtered('priority', 'high')}`)).work).toEqual([]);
  expect((await a.get('/workorders/workload?on=someday')).status).toBe(422);
});

test('unscheduled is what lacks a day or a person, and what is late', async () => {
  const before = (await a.get('/workorders/unscheduled')).body.total;
  const noDay = await work({ title: 'Xy no day', assigneeIds: [pat.userId] });
  const nobody = await work({ title: 'Xy nobody', dueDate: '2026-12-30' });
  const late = await work({ title: 'Xy late', dueDate: '2026-12-10', assigneeIds: [pat.userId] });
  await work({ title: 'Xy fine', dueDate: '2026-12-30', assigneeIds: [pat.userId] });
  const done = await work({ title: 'Xy done' });
  ok(await a.post(`/workorders/${done.id}/status`, { status: 'done' }));
  const { items, total } = (await a.get('/workorders/unscheduled?q=Xy&limit=50')).body;
  expect(items.map((w: any) => w.id).sort()).toEqual([noDay.id, nobody.id, late.id].sort());
  expect(total).toBe(3);
  expect((await week()).unscheduled).toBe(before + 3);
});

test('who sees only their own work sees only their own days', async () => {
  await work({ title: 'For Lee', estimatedMinutes: 30, dueDate: '2026-12-16', assigneeIds: [lee.userId] });
  const page = await week('on=2026-12-16', lee);
  expect(page.people.map((p: any) => p.person.name)).toEqual(['Lee']);
  expect(page.work.map((w: any) => w.title)).toEqual(['For Lee']);
});

test('people who have left or are not planned for are not shown, nor is another organization', async () => {
  const person = (await a.get(`/people/${pat.userId}`)).body;
  const off = ok(await a.patch(`/people/${pat.userId}`, { version: person.version, schedulable: false }));
  expect(rowOf(await week(), pat)).toBeUndefined();
  ok(await a.patch(`/people/${pat.userId}`, { version: off.version, schedulable: true }));
  ok(await a.post(`/people/${pat.userId}/deactivate`));
  expect(rowOf(await week(), pat)).toBeUndefined();
  const theirs = await week('on=2026-12-16', b);
  expect(theirs.people).toHaveLength(1);
  expect(theirs.work).toEqual([]);
});
