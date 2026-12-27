import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { memberships } from '../../src/server/db/schema/org';
import { roles } from '../../src/server/db/schema/roles';
import { toCsv } from '../../src/shared/csv';
import { EXPORT_KINDS } from '../../src/shared/exports';
import { ROLE_PRESETS, type Permission } from '../../src/shared/permissions';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t?.close());
beforeEach(async () => {
  t.clock.set('2026-12-15T15:00:00Z');
  a = await makeOrg(t);
});

const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const url = (kind: string, more: object = {}) => `/exports/rows?settings=${encodeURIComponent(JSON.stringify({ kind, range: DECEMBER, ...more }))}`;
/** The rows with their column names. */
const list = async (c: Client, kind: string, more: object = {}) => {
  const body = ok(await c.get(url(kind, more)));
  return body.rows.map((r: unknown[]) => Object.fromEntries(body.columns.map((col: any, i: number) => [col.key, r[i]])));
};
const make = async (path: string, body: object, c = a) => ok(await c.post(path, body), 201);
const order = (more: object = {}, c = a) => make('/workorders', { title: 'Work', ...more }, c);
async function withOnly(permissions: Permission[]): Promise<Client> {
  const c = await addMember(t, a.orgId);
  const [role] = await t.db.insert(roles).values({ organizationId: a.orgId, name: crypto.randomUUID(), permissions }).returning();
  await t.db.update(memberships).set({ roleId: role!.id }).where(eq(memberships.id, c.membershipId));
  return c;
}
const field = (id: string, type: string, more: object = {}) => ({ id, type, label: id.toUpperCase(), ...more });

test('work orders come with people, dates, costs and what was filled in', async () => {
  const hall = (await make('/locations', { name: 'Hall' })).id;
  const procedureId = (await make('/procedures', { name: 'Check', publish: true, items: [field('a', 'inspection'), field('b', 'choice', { options: [{ id: 'x', label: 'Good' }] }), field('c', 'amount'), field('d', 'text')] })).id;
  const wo = await order({ title: 'Fix, "quickly"', priority: 'high', locationId: hall, assigneeIds: [a.userId], dueDate: '2026-12-20', dueTime: '09:30', estimatedMinutes: 90, procedureId });
  for (const [id, value] of [['a', 'flag'], ['b', 'x'], ['c', 1250]]) ok(await a.put(`/workorders/${wo.id}/procedure/answers/${id}`, { value }));
  await make(`/workorders/${wo.id}/time`, { minutes: 30, rateCents: 2000 });
  await make(`/workorders/${wo.id}/other`, { description: 'Permit', amountCents: 500 });
  const [row] = await list(a, 'workorders', { procedure: 'answers' });
  expect(row).toMatchObject({
    number: wo.number, title: 'Fix, "quickly"', status: 'Open', priority: 'High', workType: 'Reactive', location: 'Hall', due: '2026-12-20 09:30', estimate: 1.5, createdAt: '2026-12-15 10:00', completedAt: null,
    hours: 0.5, labour: 10, used: 0, other: 5, total: 15, procedure: 'Check', answered: '3 of 4', score: null, answers: 'A: Flag\nB: Good\nC: 12.50',
  });
  expect(row.assignees).not.toBe('');
  expect((await list(a, 'workorders'))[0]).not.toHaveProperty('answers');
  expect((await list(a, 'workorders', { procedure: 'none' }))[0]).not.toHaveProperty('procedure');
  expect(await list(a, 'workorders', { columns: ['title', 'number'] })).toEqual([{ number: wo.number, title: 'Fix, "quickly"' }]);
});

test('the dates can be about when work was made or planned, due, or completed', async () => {
  t.clock.set('2026-12-01T04:59:00Z'); // still November here
  await order({ title: 'Due', dueDate: '2026-12-31' });
  await order({ title: 'Planned', startDate: '2026-12-01' });
  await order({ title: 'Elsewhere', dueDate: '2027-01-01' });
  const finished = await order({ title: 'Finished' });
  t.clock.set('2026-12-01T05:00:00Z');
  await order({ title: 'Made' });
  ok(await a.post(`/workorders/${finished.id}/status`, { status: 'done' }));
  const titles = async (...include: string[]) => (await list(a, 'workorders', include.length ? { include } : {})).map((r: any) => r.title);
  expect(await titles('created')).toEqual(['Planned', 'Made']);
  expect(await titles('due')).toEqual(['Due']);
  expect(await titles('completed')).toEqual(['Finished']);
  expect(await titles()).toEqual(['Due', 'Planned', 'Finished', 'Made']);
  expect((await a.get(url('workorders', { include: [] }))).status).toBe(422);
});

test('the file is a spreadsheet with plain text in it, whatever was typed', async () => {
  for (const title of ['=1+1', '@SUM(A1)', 'Two\nlines, "quoted"', 'تنظيف']) await order({ title });
  const { rows } = ok(await a.get(url('workorders', { columns: ['number', 'title'] })));
  expect(toCsv(rows)).toBe('\uFEFF1,\'=1+1\r\n2,\'@SUM(A1)\r\n3,"Two\nlines, ""quoted"""\r\n4,تنظيف\r\n');
});

test('assets and how long each status lasted', async () => {
  const boiler = (await make('/assets', { name: 'Boiler', types: ['Heating', 'Gas'], criticality: 'critical', year: 2015 })).id;
  await make('/assets', { name: 'Fan', parentId: boiler });
  ok(await a.post(`/assets/${boiler}/status`, { status: 'offline', downtimeType: 'unplanned', reason: 'Leak', note: 'Wet' }));
  t.clock.advance(90 * 60_000);
  ok(await a.post(`/assets/${boiler}/status`, { status: 'online' }));
  t.clock.advance(3600_000);
  expect(await list(a, 'assets')).toMatchObject([{ name: 'Boiler', status: 'Online', types: 'Heating, Gas', criticality: 'Critical', year: 2015, parent: null }, { name: 'Fan', parent: 'Boiler' }]);
  expect(await list(a, 'asset_status')).toMatchObject([
    { asset: 'Boiler', status: 'Online', from: '2026-12-15 11:30', until: null, hours: 1 },
    { asset: 'Boiler', status: 'Offline', downtimeType: 'Unplanned', reason: 'Leak', from: '2026-12-15 10:00', until: '2026-12-15 11:30', hours: 1.5, note: 'Wet' },
    { asset: 'Fan', status: 'Online', until: null, hours: 2.5 },
    { asset: 'Boiler', status: 'Online', until: '2026-12-15 10:00', hours: 0 },
  ]);
  expect(await list(a, 'assets', { filter: [{ field: 'criticality', op: 'in', values: ['critical'] }] })).toHaveLength(1);
  expect(await list(a, 'asset_status', { filter: [{ field: 'criticality', op: 'not_in', values: ['critical'] }] })).toMatchObject([{ asset: 'Fan' }]);
  expect(await list(a, 'asset_status', { range: { from: '2026-11-01', to: '2026-12-14' } })).toEqual([]);
});

test('places, parts and what moved', async () => {
  const hall = (await make('/locations', { name: 'Hall', address: '1 Road' })).id;
  const store = (await make('/locations', { name: 'Store', parentId: hall })).id;
  const filter = (await make('/parts', { name: 'Filter', unitCostCents: 250, stock: [{ locationId: store, area: 'Shelf 2', quantity: 4, minimum: 5 }] })).id;
  const limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
  const wo = await order();
  await make(`/workorders/${wo.id}/parts`, { partId: filter, locationId: store, quantity: 1.5 });
  expect(await list(a, 'locations')).toMatchObject([{ name: 'Hall', address: '1 Road', within: null }, { name: 'Store', within: 'Hall' }]);
  expect(await list(a, 'parts')).toMatchObject([{ name: 'Filter', quantity: 2.5, minimum: 5, restock: 'Yes', stock: 'Store (Shelf 2): 2.5', unitCost: 2.5, worth: 6.25 }]);
  expect(await list(a, 'part_moves')).toMatchObject([{ part: 'Filter', kind: 'Used', change: -1.5, after: 2.5, order: `#${wo.number}`, location: 'Store' }, { kind: 'First entered', change: 4, order: null }]);
  // Someone who may not see that work does not learn its number.
  expect((await list(limited, 'part_moves'))[0]).toMatchObject({ kind: 'Used', order: null });
});

test('meters, readings, vendors and requests', async () => {
  const meter = (await make('/meters', { name: 'Runtime', unit: 'hours', frequency: { every: 1, unit: 'month' } })).id;
  await make(`/meters/${meter}/readings`, { value: 120.5, note: 'Ok' });
  await make('/vendors', { name: 'Cool Air', contacts: [{ name: 'Pat', role: 'Sales', email: 'pat@example.com', phone: '' }, { name: '', role: '', email: '', phone: '555 0100' }] });
  const asked = await make('/requests', { title: 'Leak', priority: 'low' });
  ok(await a.post(`/requests/${asked.id}/decline`, { reason: 'Twice' }));
  expect(await list(a, 'meters')).toMatchObject([{ name: 'Runtime', unit: 'hours', last: 120.5, lastAt: '2026-12-15 10:00', frequency: 'Every month', nextDue: '2027-01-15' }]);
  expect(await list(a, 'meter_readings')).toMatchObject([{ at: '2026-12-15 10:00', meter: 'Runtime', value: 120.5, unit: 'hours', note: 'Ok' }]);
  expect(await list(a, 'vendors')).toMatchObject([{ name: 'Cool Air', contacts: 'Pat, Sales, pat@example.com\n555 0100' }]);
  expect(await list(a, 'requests')).toMatchObject([{ number: asked.number, title: 'Leak', status: 'Declined', priority: 'Low', reason: 'Twice', order: null }]);
  expect(await list(a, 'requests', { range: { from: '2026-11-01', to: '2026-11-30' } })).toEqual([]);
});

test('time and costs line by line, and by person', async () => {
  const helper = await addMember(t, a.orgId);
  const store = (await make('/locations', { name: 'Store' })).id;
  const filter = (await make('/parts', { name: 'Filter', unitCostCents: 250, stock: [{ locationId: store, quantity: 9 }] })).id;
  const [one, two] = [await order({ title: 'One' }), await order({ title: 'Two', priority: 'high' })];
  await make(`/workorders/${one.id}/time`, { minutes: 60, rateCents: 3000, workedOn: '2026-12-02', note: 'Slow' });
  await make(`/workorders/${two.id}/time`, { minutes: 30, rateCents: 3000, type: 'travel' });
  await make(`/workorders/${two.id}/time`, { minutes: 30, rateCents: 1000, userId: helper.userId });
  await make(`/workorders/${two.id}/time`, { minutes: 600, rateCents: 1000, workedOn: '2026-11-30' });
  await make(`/workorders/${two.id}/parts`, { partId: filter, locationId: store, quantity: 2 });
  await make(`/workorders/${one.id}/other`, { description: 'Permit', amountCents: 500 });
  const rows = await list(a, 'time_costs');
  expect(rows.map((r: any) => [r.day, r.title, r.kind, r.item, r.hours, r.quantity, r.amount])).toEqual([
    ['2026-12-02', 'One', 'Time', 'Work', 1, null, 30],
    ['2026-12-15', 'One', 'Other cost', 'Permit', null, null, 5],
    ['2026-12-15', 'Two', 'Time', 'Travel', 0.5, null, 15],
    ['2026-12-15', 'Two', 'Time', 'Work', 0.5, null, 5],
    ['2026-12-15', 'Two', 'Part', 'Filter', null, 2, 5],
  ]);
  expect(await list(a, 'labour')).toMatchObject([{ orders: 2, work: 1, travel: 0.5, hours: 1.5, share: 75, amount: 45 }, { orders: 1, hours: 0.5, share: 25, amount: 5 }]);
  expect(await list(a, 'labour', { filter: [{ field: 'priority', op: 'in', values: ['high'] }] })).toMatchObject([{ hours: 0.5 }, { hours: 0.5 }]);
  // The first rows only, with how many there are.
  expect(ok(await a.get(`${url('time_costs')}&limit=2`))).toMatchObject({ total: 5, from: '2026-12-01', rows: [expect.anything(), expect.anything()] });
});

test('nobody gets out more than they may see', async () => {
  const hidden = await order({ title: 'Secret' });
  await make(`/workorders/${hidden.id}/time`, { minutes: 60, rateCents: 3000 });
  const gone = await order({ title: 'Gone' });
  ok(await a.del(`/workorders/${gone.id}`));
  expect((await list(a, 'workorders')).map((r: any) => r.title)).toEqual(['Secret']);
  const limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
  for (const kind of ['workorders', 'time_costs', 'labour']) expect(await list(limited, kind), kind).toEqual([]);

  const blind = await withOnly(ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view'));
  for (const kind of EXPORT_KINDS) {
    const { columns } = ok(await blind.get(url(kind)));
    expect(columns.filter((c: any) => c.cost), kind).toEqual([]);
  }
  expect((await blind.get(url('workorders', { columns: ['labour'] }))).status).toBe(422);
  expect(ok(await blind.get(url('workorders', { columns: ['title', 'labour'] }))).columns).toHaveLength(1);

  const requester = await addMember(t, a.orgId, 'requester');
  for (const kind of EXPORT_KINDS) expect((await requester.get(url(kind))).status, kind).toBe(kind === 'requests' ? 200 : 403);
  const other = await makeOrg(t);
  for (const kind of EXPORT_KINDS) expect(ok(await other.get(url(kind))).total, kind).toBe(0);
});

test('settings that make no sense are refused', async () => {
  for (const more of [{ kind: 'people' }, { range: { from: '2026-12-31', to: '2026-12-01' } }, { columns: [] }, { filter: [{ field: 'nope', op: 'in', values: ['x'] }] }]) expect((await a.get(url('assets', more))).status, JSON.stringify(more)).toBe(422);
  expect((await a.get('/exports/rows?settings=nonsense')).status).toBe(422);
});
