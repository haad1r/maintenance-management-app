import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { activity } from '../../src/server/db/schema/activity';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
});
beforeEach(() => t.clock.set('2026-12-15T15:00:00Z'));
afterAll(() => t?.close());

const make = async (more: object = {}) => ok(await a.post('/meters', { name: 'Run hours', unit: 'hours', ...more }), 201);
const read = async (id: string, value: number, more: object = {}, c = a) => ok(await c.post(`/meters/${id}/readings`, { value, ...more }), 201);
const meter = async (id: string) => ok(await a.get(`/meters/${id}`));
const find = async (filter: object[]) => ok(await a.get(`/meters?filter=${encodeURIComponent(JSON.stringify(filter))}`)).items.map((m: any) => m.name);

test('a meter keeps its details and place', async () => {
  const hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  const closet = ok(await a.post('/locations', { name: 'Closet', parentId: hall }), 201).id;
  const asset = ok(await a.post('/assets', { name: 'Air handler' }), 201).id;
  const made = await make({ name: 'Pressure', description: 'On the side', unit: 'psi', assetId: asset, locationId: closet, frequency: { every: 2, unit: 'week' } });
  expect(made).toMatchObject({ name: 'Pressure', description: 'On the side', unit: 'psi', asset: { name: 'Air handler' }, location: { name: 'Closet' }, frequency: { every: 2, unit: 'week' }, last: null, nextDue: '2026-12-29', overdue: false });
  expect(await find([{ field: 'location', op: 'in', values: [hall] }])).toEqual(['Pressure']);
  expect(await find([{ field: 'asset', op: 'in', values: [asset] }])).toEqual(['Pressure']);
  expect(await find([{ field: 'unit', op: 'in', values: ['psi'] }])).toEqual(['Pressure']);
  expect(ok(await a.get('/choices/meter_units')).items).toContain('psi');
  const changed = ok(await a.patch(`/meters/${made.id}`, { version: made.version, frequency: null, name: 'Water pressure' }));
  expect(changed).toMatchObject({ name: 'Water pressure', frequency: null, nextDue: null });
  expect((await a.patch(`/meters/${made.id}`, { version: made.version, name: 'Old' })).status).toBe(409);
  ok(await a.del(`/meters/${made.id}`));
  expect((await a.get(`/meters/${made.id}`)).status).toBe(404);
});

test('input is checked', async () => {
  for (const [body, field] of [[{ name: 'X' }, 'unit'], [{ name: 'X', unit: ' ' }, 'unit'], [{ name: 'X', unit: 'C', frequency: { every: 0, unit: 'day' } }, 'frequency.every']] as const) {
    const res = await a.post('/meters', body);
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.error.fields)).toContain(field);
  }
  const { id } = await make();
  for (const body of [{}, { value: 'much' }, { value: 1.2345 }, { value: 1e15 }, { value: 1, at: '2026-12-16T15:00:00Z' }]) {
    expect((await a.post(`/meters/${id}/readings`, body)).status, JSON.stringify(body)).toBe(422);
  }
});

test('the last reading is the one taken last, whatever the order they were entered in', async () => {
  const { id } = await make({ frequency: { every: 1, unit: 'week' } });
  const first = await read(id, 100.125, { note: 'Display was dim' });
  expect(first).toMatchObject({ value: 100.125, note: 'Display was dim', by: { id: a.userId } });
  await read(id, 90, { at: '2026-12-10T12:00:00Z' });
  expect(await meter(id)).toMatchObject({ last: { value: 100.125, at: '2026-12-15T15:00:00.000Z' }, nextDue: '2026-12-22' });
  t.clock.set('2026-12-16T15:00:00Z');
  const newest = await read(id, -4);
  expect(await meter(id)).toMatchObject({ last: { value: -4 }, nextDue: '2026-12-23' });
  expect(ok(await a.get(`/meters/${id}/readings`)).items.map((r: any) => r.value)).toEqual([-4, 100.125, 90]);
  // Taking one back brings back the one before.
  ok(await a.patch(`/meters/${id}/readings/${newest.id}`, { value: 120 }));
  expect((await meter(id)).last.value).toBe(120);
  ok(await a.del(`/meters/${id}/readings/${newest.id}`));
  expect(await meter(id)).toMatchObject({ last: { value: 100.125 }, nextDue: '2026-12-22' });
  expect(ok(await a.get(`/meters/${id}/readings`)).total).toBe(2);
});

test('it is overdue from the day after it should have been read', async () => {
  const { id } = await make({ name: 'Weekly', frequency: { every: 1, unit: 'week' } });
  t.clock.set('2026-12-22T23:00:00Z');
  expect((await meter(id)).overdue).toBe(false);
  // Midnight there is five hours later.
  t.clock.set('2026-12-23T04:30:00Z');
  expect((await meter(id)).overdue).toBe(false);
  t.clock.set('2026-12-23T15:00:00Z');
  expect((await meter(id)).overdue).toBe(true);
  expect(await find([{ field: 'overdue', op: 'in', values: ['yes'] }])).toEqual(expect.arrayContaining(['Weekly']));
  await read(id, 5);
  expect((await meter(id)).overdue).toBe(false);
  expect(await find([{ field: 'overdue', op: 'in', values: ['yes'] }])).not.toContain('Weekly');
});

test('people change only their own readings, unless they may edit any meter', async () => {
  const { id } = await make();
  const role = ok(await a.post('/roles', { name: 'Readers', permissions: ['meter.view', 'meter.record'] }), 201);
  const c = await addMember(t, a.orgId);
  ok(await a.patch(`/people/${c.userId}`, { version: 1, roleId: role.id }));
  const theirs = await read(id, 1, {}, c);
  const mine = await read(id, 2);
  ok(await c.patch(`/meters/${id}/readings/${theirs.id}`, { value: 3 }));
  expect((await c.patch(`/meters/${id}/readings/${mine.id}`, { value: 3 })).status).toBe(403);
  expect((await c.del(`/meters/${id}/readings/${mine.id}`)).status).toBe(403);
  expect((await c.post('/meters', { name: 'X', unit: 'C' })).status).toBe(403);
  ok(await a.patch(`/meters/${id}/readings/${theirs.id}`, { value: 4 }));
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.get(`/meters/${id}`)).status).toBe(403);
  expect((await requester.post(`/meters/${id}/readings`, { value: 1 })).status).toBe(403);
});

test('other organizations are kept apart, and two readings at once are both kept', async () => {
  const { id } = await make();
  expect((await b.get(`/meters/${id}`)).status).toBe(404);
  expect((await b.post(`/meters/${id}/readings`, { value: 1 })).status).toBe(404);
  const [one] = await Promise.all([read(id, 1), read(id, 2)]);
  expect(ok(await a.get(`/meters/${id}/readings`)).total).toBe(2);
  const other = await make({ name: 'Other' });
  expect((await a.patch(`/meters/${other.id}/readings/${one.id}`, { value: 9 })).status).toBe(404);
  expect((await b.del(`/meters/${id}/readings/${one.id}`)).status).toBe(404);
  const theirs = ok(await b.post('/assets', { name: 'Elsewhere' }), 201).id;
  expect((await a.post('/meters', { name: 'X', unit: 'C', assetId: theirs })).status).toBe(422);
});

test('readings are in the history of the meter', async () => {
  const { id } = await make();
  const r = await read(id, 1);
  ok(await a.patch(`/meters/${id}/readings/${r.id}`, { value: 2 }));
  ok(await a.del(`/meters/${id}/readings/${r.id}`));
  const rows = await t.db.select().from(activity).where(eq(activity.subjectId, id)).orderBy(activity.seq);
  expect(rows.map((r) => r.verb)).toEqual(['created', 'reading_added', 'reading_changed', 'reading_removed']);
});
