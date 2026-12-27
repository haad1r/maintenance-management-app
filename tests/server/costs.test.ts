import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { activity } from '../../src/server/db/schema/activity';
import { roles } from '../../src/server/db/schema/roles';
import { memberships } from '../../src/server/db/schema/org';
import { costOf, labourOf } from '../../src/shared/money';
import { ROLE_PRESETS, type Permission } from '../../src/shared/permissions';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let pat: Client;
let lee: Client;
/** Does work, but may not see money. */
let blind: Client;
/** Does work, but may not edit it. */
let helper: Client;
let outsider: Client;
let hall: string;
let shed: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);

async function withOnly(name: string, permissions: Permission[]): Promise<Client> {
  const c = await addMember(t, a.orgId, 'full_user', { name });
  const [role] = await t.db.insert(roles).values({ organizationId: a.orgId, name, permissions }).returning();
  await t.db.update(memberships).set({ roleId: role!.id }).where(eq(memberships.id, c.membershipId));
  return c;
}

beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  outsider = await makeOrg(t, 'B');
  pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  lee = await addMember(t, a.orgId, 'full_user', { name: 'Lee' });
  blind = await withOnly('Blind', ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view'));
  helper = await withOnly('Helper', ['workorder.view', 'workorder.change_status', 'part.view', 'cost.view']);
  hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  shed = ok(await a.post('/locations', { name: 'Shed' }), 201).id;
  await rate(pat, 3333);
});
afterAll(() => t?.close());

async function rate(c: Client, hourlyRateCents: number | null) {
  const { version } = ok(await a.get(`/people/${c.userId}`));
  return ok(await a.patch(`/people/${c.userId}`, { version, hourlyRateCents }));
}
const order = async (more: object = {}, c = a) => ok(await c.post('/workorders', { title: 'Service the air handler', ...more }), 201);
const part = async (more: object = {}) => ok(await a.post('/parts', { name: 'Filter', unitCostCents: 1299, stock: [{ locationId: hall, quantity: 10 }], ...more }), 201).id as string;
const costs = async (id: string, c = a) => ok(await c.get(`/workorders/${id}/costs`));
const stock = async (id: string) => Object.fromEntries(ok(await a.get(`/parts/${id}`)).stock.map((s: any) => [s.location.name, s.quantity]));
const reasons = async (id: string) => ok(await a.get(`/parts/${id}/moves`)).items.map((m: any) => m.reason);
const find = async (filter: object[], c = a) => ok(await c.get(`/workorders?filter=${encodeURIComponent(JSON.stringify(filter))}`)).items.map((w: any) => w.id);

test('amounts are worked out exactly, with odd cents', () => {
  expect(labourOf(50, 3333)).toBe(2778); // 2777.5
  expect(labourOf(1, 59)).toBe(1);
  expect(labourOf(90, null)).toBe(0);
  expect(costOf(0.1, 15)).toBe(2); // 1.5
  expect(costOf(3, 1299)).toBe(3897);
  expect(costOf(1.005, 1000)).toBe(1005);
  expect(costOf(2, null)).toBe(0);
});

test('time, parts and other costs add up', async () => {
  const wo = await order();
  const filter = await part();
  const shop = ok(await a.post('/vendors', { name: 'Filter Shop' }), 201);
  ok(await pat.post(`/workorders/${wo.id}/time`, { minutes: 50, note: 'Cleaned it' }), 201);
  ok(await pat.post(`/workorders/${wo.id}/time`, { minutes: 7, type: 'travel', workedOn: '2026-12-14' }), 201);
  ok(await pat.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity: 2.5 }), 201);
  ok(await pat.post(`/workorders/${wo.id}/other`, { description: 'Crane', amountCents: 12345, vendorId: shop.id }), 201);
  const c = await costs(wo.id);
  expect(c.time).toEqual([
    expect.objectContaining({ person: expect.objectContaining({ id: pat.userId }), type: 'travel', workedOn: '2026-12-14', minutes: 7, rateCents: 3333, costCents: 389, running: false }),
    expect.objectContaining({ type: 'work', workedOn: '2026-12-15', minutes: 50, costCents: 2778, note: 'Cleaned it' }),
  ]);
  expect(c.parts).toEqual([expect.objectContaining({ part: { id: filter, name: 'Filter', deleted: false }, location: expect.objectContaining({ name: 'Hall' }), quantity: 2.5, unitCostCents: 1299, costCents: 3248 })]);
  expect(c.other).toEqual([expect.objectContaining({ description: 'Crane', amountCents: 12345, vendor: expect.objectContaining({ name: 'Filter Shop' }) })]);
  expect(c.totals).toEqual({ minutes: 57, labourCents: 3167, partsCents: 3248, otherCents: 12345, totalCents: 18760 });
  expect(await stock(filter)).toEqual({ Hall: 7.5 });
  const [move] = ok(await a.get(`/parts/${filter}/moves`)).items;
  expect(move).toMatchObject({ reason: 'used', change: -2.5, workOrder: { id: wo.id, number: wo.number } });
});

test('a later rate or unit cost leaves old entries alone', async () => {
  const wo = await order();
  const filter = await part();
  ok(await pat.post(`/workorders/${wo.id}/time`, { minutes: 60 }), 201);
  ok(await pat.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity: 1 }), 201);
  await rate(pat, 9900);
  const { version } = ok(await a.get(`/parts/${filter}`));
  ok(await a.patch(`/parts/${filter}`, { version, unitCostCents: 5000 }));
  const entry = (await costs(wo.id)).parts[0];
  ok(await pat.patch(`/workorders/${wo.id}/parts/${entry.id}`, { quantity: 2 }));
  const time = (await costs(wo.id)).time[0];
  ok(await pat.patch(`/workorders/${wo.id}/time/${time.id}`, { minutes: 120 }));
  expect((await costs(wo.id)).totals).toMatchObject({ labourCents: 6666, partsCents: 2598 });
  await rate(pat, 3333);
});

test('changing or removing what was used puts back exactly the difference', async () => {
  const wo = await order();
  const filter = await part();
  const use = async (quantity: number, locationId = hall) => ok(await pat.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId, quantity }), 201).id;
  const entry = await use(4);
  ok(await pat.patch(`/workorders/${wo.id}/parts/${entry}`, { quantity: 1 }));
  expect(await stock(filter)).toEqual({ Hall: 9 });
  ok(await pat.patch(`/workorders/${wo.id}/parts/${entry}`, { quantity: 1 }));
  ok(await pat.patch(`/workorders/${wo.id}/parts/${entry}`, { locationId: shed, quantity: 2 }));
  expect(await stock(filter)).toEqual({ Hall: 10, Shed: -2 });
  ok(await pat.del(`/workorders/${wo.id}/parts/${entry}`));
  expect((await pat.del(`/workorders/${wo.id}/parts/${entry}`)).status).toBe(404);
  expect(await stock(filter)).toEqual({ Hall: 10, Shed: 0 });
  expect(await reasons(filter)).toEqual(['returned', 'used', 'returned', 'returned', 'used', 'initial']);
  // Two people removing the same entry at once put it back once.
  const second = await use(3);
  const both = await Promise.all([a, pat].map((c) => c.del(`/workorders/${wo.id}/parts/${second}`)));
  expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
  expect(await stock(filter)).toEqual({ Hall: 10, Shed: 0 });
});

test('finishing, reopening and repeating leave stock alone; deleting puts parts back once', async () => {
  const filter = await part();
  const wo = await order({ dueDate: '2026-12-16', recurrence: { kind: 'daily', every: 1 }, parts: [{ partId: filter, locationId: hall, quantity: 2 }] });
  ok(await pat.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity: 3 }), 201);
  const status = async (id: string, s: string) => ok(await a.post(`/workorders/${id}/status`, { status: s }));
  const done = await status(wo.id, 'done');
  await status(wo.id, 'open');
  await status(wo.id, 'done');
  expect(await stock(filter)).toEqual({ Hall: 7 });
  const next = ok(await a.get(`/workorders/${done.next.id}`));
  expect(next.parts).toEqual([{ part: { id: filter, name: 'Filter', deleted: false }, location: { id: hall, name: 'Hall', deleted: false }, quantity: 2 }]);
  expect(await costs(next.id)).toMatchObject({ time: [], parts: [], other: [], totals: { totalCents: 0 } });
  ok(await a.del(`/workorders/${wo.id}`));
  expect((await a.del(`/workorders/${wo.id}`)).status).toBe(404);
  expect(await stock(filter)).toEqual({ Hall: 10 });
  expect((await pat.del(`/workorders/${wo.id}/parts/${crypto.randomUUID()}`)).status).toBe(404);
});

test('parts of sub-work orders come back when their parent is deleted', async () => {
  const filter = await part();
  const wo = await order();
  const sub = await order({ parentId: wo.id });
  ok(await a.post(`/workorders/${sub.id}/parts`, { partId: filter, locationId: hall, quantity: 4 }), 201);
  ok(await a.del(`/workorders/${wo.id}`));
  expect(await stock(filter)).toEqual({ Hall: 10 });
});

test('what was used can be put back after its part or location was deleted', async () => {
  const wo = await order();
  const old = ok(await a.post('/locations', { name: 'Old shed' }), 201).id;
  const filter = await part({ stock: [{ locationId: old, quantity: 2 }] });
  const gone = await part();
  const use = async (partId: string, locationId: string) => ok(await a.post(`/workorders/${wo.id}/parts`, { partId, locationId, quantity: 2 }), 201).id;
  const [first, second] = [await use(filter, old), await use(gone, hall)];
  ok(await a.del(`/locations/${old}`));
  ok(await a.del(`/parts/${gone}`));
  expect((await costs(wo.id)).parts.map((p: any) => [p.part.deleted, p.location.deleted])).toEqual([[false, true], [true, false]]);
  ok(await a.del(`/workorders/${wo.id}/parts/${first}`));
  ok(await a.del(`/workorders/${wo.id}/parts/${second}`));
  expect(await stock(filter)).toEqual({ 'Old shed': 2 });
  // A deleted part cannot be used again.
  expect((await a.post(`/workorders/${wo.id}/parts`, { partId: gone, locationId: hall, quantity: 1 })).body.error.fields).toHaveProperty('partId');
});

test('two people using the last one are both recorded, and told it went below zero', async () => {
  const filter = await part({ stock: [{ locationId: hall, quantity: 1 }] });
  const wo = await order();
  const uses = await Promise.all([a, pat].map((c) => c.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity: 1 })));
  expect(uses.map((r) => ok(r, 201).left).sort()).toEqual([-1, 0]);
  expect((await costs(wo.id)).parts).toHaveLength(2);
});

test('a timer runs once for each person, and is written down when stopped', async () => {
  const wo = await order();
  t.clock.set('2026-12-15T23:50:00Z');
  ok(await pat.post(`/workorders/${wo.id}/timer/start`));
  ok(await pat.post(`/workorders/${wo.id}/timer/start`));
  ok(await lee.post(`/workorders/${wo.id}/timer/start`));
  let c = await costs(wo.id);
  expect(c.time).toHaveLength(2);
  expect(c.time.every((e: any) => e.running && e.minutes === null && e.startedAt)).toBe(true);
  expect(c.totals).toMatchObject({ minutes: 0, labourCents: 0 });
  // Past midnight, the work still belongs to the day it began.
  t.clock.set('2026-12-16T07:05:00Z');
  ok(await pat.post(`/workorders/${wo.id}/timer/stop`));
  expect((await pat.post(`/workorders/${wo.id}/timer/stop`)).status).toBe(422);
  c = await costs(wo.id);
  expect(c.time.find((e: any) => e.person.id === pat.userId)).toMatchObject({ running: false, minutes: 435, workedOn: '2026-12-15' });
  expect(c.time.find((e: any) => e.person.id === lee.userId)).toMatchObject({ running: true });
  // A clock set back never makes negative time.
  t.clock.set('2026-12-15T10:00:00Z');
  ok(await lee.post(`/workorders/${wo.id}/timer/stop`));
  expect((await costs(wo.id)).time.find((e: any) => e.person.id === lee.userId).minutes).toBe(1);
  t.clock.set('2026-12-15T15:00:00Z');
});

test('the hour that is skipped in spring is not counted', async () => {
  t.clock.set('2027-03-14T06:30:00Z'); // 1:30 AM in New York, half an hour before the clocks go forward
  const wo = await order({}, pat);
  ok(await pat.post(`/workorders/${wo.id}/timer/start`));
  t.clock.advance(60 * 60_000);
  ok(await pat.post(`/workorders/${wo.id}/timer/stop`));
  expect((await costs(wo.id)).time[0]).toMatchObject({ minutes: 60, workedOn: '2027-03-14' });
  t.clock.set('2026-12-15T15:00:00Z');
});

test('Done stops every timer, also in sub-work orders, and none can start afterwards', async () => {
  const wo = await order();
  const sub = await order({ parentId: wo.id });
  ok(await pat.post(`/workorders/${wo.id}/timer/start`));
  ok(await lee.post(`/workorders/${wo.id}/timer/start`));
  ok(await pat.post(`/workorders/${sub.id}/timer/start`));
  t.clock.advance(30 * 60_000);
  ok(await a.post(`/workorders/${wo.id}/status`, { status: 'done' }));
  for (const id of [wo.id, sub.id]) expect((await costs(id)).time.every((e: any) => !e.running && e.minutes === 30)).toBe(true);
  expect((await pat.post(`/workorders/${wo.id}/timer/start`)).status).toBe(422);
  // Forgotten work can still be written down.
  ok(await pat.post(`/workorders/${wo.id}/time`, { minutes: 5 }), 201);
  // Deleting ends them too.
  const other = await order();
  ok(await pat.post(`/workorders/${other.id}/timer/start`));
  ok(await a.del(`/workorders/${other.id}`));
  t.clock.set('2026-12-15T15:00:00Z');
});

test('people write down their own work; those who may edit it can do so for others', async () => {
  const wo = await order();
  expect((await helper.post(`/workorders/${wo.id}/time`, { minutes: 5, userId: pat.userId })).status).toBe(403);
  const own = ok(await helper.post(`/workorders/${wo.id}/time`, { minutes: 5 }), 201).id;
  const pats = ok(await a.post(`/workorders/${wo.id}/time`, { minutes: 15, userId: pat.userId }), 201).id;
  expect((await helper.patch(`/workorders/${wo.id}/time/${pats}`, { minutes: 1 })).status).toBe(403);
  expect((await helper.del(`/workorders/${wo.id}/time/${pats}`)).status).toBe(403);
  ok(await helper.patch(`/workorders/${wo.id}/time/${own}`, { minutes: 6, note: 'Longer' }));
  expect((await helper.patch(`/workorders/${wo.id}/time/${own}`, { userId: pat.userId })).status).toBe(403);
  ok(await pat.del(`/workorders/${wo.id}/time/${pats}`));
  expect((await a.post(`/workorders/${wo.id}/time`, { minutes: 5, userId: outsider.userId })).status).toBe(422);
  // The same holds for parts and costs.
  const filter = await part();
  const used = ok(await pat.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity: 1 }), 201).id;
  expect((await helper.del(`/workorders/${wo.id}/parts/${used}`)).status).toBe(403);
  const crane = ok(await pat.post(`/workorders/${wo.id}/other`, { description: 'Crane', amountCents: 100 }), 201).id;
  expect((await helper.patch(`/workorders/${wo.id}/other/${crane}`, { amountCents: 1 })).status).toBe(403);
});

test('someone else’s timer can be stopped by those who may edit the work', async () => {
  const wo = await order();
  ok(await pat.post(`/workorders/${wo.id}/timer/start`));
  expect((await helper.post(`/workorders/${wo.id}/timer/stop`, { userId: pat.userId })).status).toBe(403);
  const running = (await costs(wo.id)).time[0].id;
  expect((await pat.patch(`/workorders/${wo.id}/time/${running}`, { minutes: 5 })).status).toBe(422);
  ok(await a.post(`/workorders/${wo.id}/timer/stop`, { userId: pat.userId }));
  expect((await costs(wo.id)).time[0].running).toBe(false);
});

test('money stays hidden from those who may not see it, wherever it could show', async () => {
  const wo = await order({ assigneeIds: [blind.userId] });
  const filter = await part();
  const heard: unknown[] = [];
  t.app.events.add({ orgId: a.orgId, userId: blind.userId, send: (e) => heard.push(e), close: () => {} });
  ok(await pat.post(`/workorders/${wo.id}/time`, { minutes: 61 }), 201);
  ok(await pat.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity: 1 }), 201);
  ok(await pat.post(`/workorders/${wo.id}/other`, { description: 'Crane', amountCents: 98765 }), 201);
  const seen = await costs(wo.id, blind);
  expect(seen.time[0]).toMatchObject({ minutes: 61, rateCents: null, costCents: null });
  expect(seen.parts[0]).toMatchObject({ quantity: 1, unitCostCents: null, costCents: null });
  expect(seen.other[0]).toMatchObject({ description: 'Crane', amountCents: null });
  expect(seen.totals).toEqual({ minutes: 61, labourCents: null, partsCents: null, otherCents: null, totalCents: null });
  const readable = (v: unknown) => JSON.stringify(v).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '');
  const everything = readable([
    seen, heard, await blind.get(`/workorders/${wo.id}`), await blind.get('/workorders'), await blind.get(`/workorders/${wo.id}/feed`), await blind.get('/notifications'),
    await blind.get(`/people/${pat.userId}`), await blind.get(`/parts/${filter}`), await blind.get(`/parts/${filter}/moves`),
  ]);
  for (const secret of ['98765', '3333', '1299', '3388', '987.65', '12.99']) expect(everything).not.toContain(secret);
  expect(heard.length).toBeGreaterThan(2);
  // Nor can they set what they cannot see.
  expect((await blind.post(`/workorders/${wo.id}/other`, { description: 'Crane', amountCents: 5 })).status).toBe(403);
  expect((await blind.post(`/workorders/${wo.id}/time`, { minutes: 5, rateCents: 1 })).status).toBe(403);
  ok(await blind.post(`/workorders/${wo.id}/time`, { minutes: 5 }), 201);
  // Nobody can ask for work by what it cost.
  expect((await blind.get(`/workorders?sort=totalCents:asc`)).status).toBe(422);
  const [row] = await t.db.select().from(activity).where(eq(activity.verb, 'other_cost_added'));
  expect(JSON.stringify(row!.changes)).not.toMatch(/12345|98765/);
});

test('the shared page says nothing of costs or parts', async () => {
  const filter = await part();
  const wo = await order({ parts: [{ partId: filter, locationId: null, quantity: 1 }] });
  ok(await pat.post(`/workorders/${wo.id}/other`, { description: 'Crane hire', amountCents: 98765 }), 201);
  const link = ok(await a.put(`/workorders/${wo.id}/share`, { canUpdate: true, expiresOn: null }));
  const { token } = link.share;
  const page = JSON.stringify(ok(await outsider.get(`/public/shares/${token}`)));
  for (const secret of ['Crane', '98765', 'Filter', 'cost']) expect(page).not.toContain(secret);
});

test('only people who manage others and see costs see an hourly rate', async () => {
  expect(ok(await a.get(`/people/${pat.userId}`)).hourlyRateCents).toBe(3333);
  expect(ok(await lee.get(`/people/${pat.userId}`)).hourlyRateCents).toBeNull();
  expect((await a.patch(`/people/${pat.userId}`, { version: ok(await a.get(`/people/${pat.userId}`)).version, hourlyRateCents: -5 })).status).toBe(422);
});

test('planned parts are kept, checked, and say whether there is enough', async () => {
  const filter = await part({ stock: [{ locationId: hall, quantity: 3 }, { locationId: shed, quantity: 1 }] });
  const belt = await part({ name: 'Belt', stock: [] });
  const wo = await order({ parts: [{ partId: filter, locationId: hall, quantity: 3 }] });
  expect(wo.partsAvailable).toBe(true);
  const bad = async (parts: object[], field: string) => expect(Object.keys((await a.patch(`/workorders/${wo.id}`, { version: wo.version, parts })).body.error.fields)).toContain(field);
  await bad([{ partId: filter, locationId: null, quantity: 1 }, { partId: filter, locationId: hall, quantity: 1 }], 'parts.1.partId');
  await bad([{ partId: filter, locationId: null, quantity: 0 }], 'parts.0.quantity');
  await bad([{ partId: crypto.randomUUID(), locationId: null, quantity: 1 }], 'parts');
  const more = ok(await a.patch(`/workorders/${wo.id}`, { version: wo.version, parts: [{ partId: filter, locationId: hall, quantity: 3 }, { partId: belt, locationId: null, quantity: 1 }] }));
  expect(more.partsAvailable).toBe(false);
  const without = await order();
  expect(without).toMatchObject({ parts: [], partsAvailable: null });
  const only = (value: string) => find([{ field: 'partAvailability', op: 'in', values: [value] }, { field: 'part', op: 'in', values: [filter] }]);
  expect([await only('missing'), await only('available')]).toEqual([[wo.id], []]);
  // What was used already is no longer needed.
  ok(await a.post(`/parts/${belt}/restock`, { locationId: shed, quantity: 1 }));
  ok(await a.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity: 3 }), 201);
  expect(ok(await a.get(`/workorders/${wo.id}`)).partsAvailable).toBe(true);
  // Used but never planned counts for the part filter too.
  ok(await a.post(`/workorders/${without.id}/parts`, { partId: belt, locationId: shed, quantity: 1 }), 201);
  expect((await find([{ field: 'part', op: 'in', values: [belt] }])).sort()).toEqual([wo.id, without.id].sort());
  expect(await find([{ field: 'partAvailability', op: 'in', values: ['none'] }, { field: 'part', op: 'in', values: [belt] }])).toEqual([without.id]);
});

test('a template brings its parts along, without those deleted since', async () => {
  const [filter, belt] = [await part(), await part({ name: 'Belt' })];
  const line = (partId: string, locationId: string | null = null) => ({ partId, locationId, quantity: 2 });
  const template = ok(await a.post('/templates', { name: 'Filter change', parts: [line(filter, hall), line(belt)], required: ['parts'] }), 201);
  expect(template.parts).toHaveLength(2);
  ok(await a.del(`/parts/${belt}`));
  const wo = await order({ templateId: template.id });
  expect(wo.parts).toEqual([{ part: { id: filter, name: 'Filter', deleted: false }, location: { id: hall, name: 'Hall', deleted: false }, quantity: 2 }]);
  expect((await a.post('/workorders', { title: 'Empty', templateId: template.id, parts: [] })).body.error.fields).toHaveProperty('parts');
});

test('running low is told once, until there is more again', async () => {
  const team = ok(await a.post('/teams', { name: 'Stores', members: [{ userId: lee.userId }] }), 201);
  const filter = await part({ teamIds: [team.id], stock: [{ locationId: hall, quantity: 5, minimum: 3 }] });
  const wo = await order();
  const use = (quantity: number) => pat.post(`/workorders/${wo.id}/parts`, { partId: filter, locationId: hall, quantity });
  const notices = async (c: Client) => (await c.get('/notifications')).body.items.filter((n: any) => n.type === 'low_stock' && n.path === `/parts/${filter}`);
  ok(await use(1), 201);
  expect(await notices(lee)).toHaveLength(0);
  ok(await use(1), 201);
  ok(await use(1), 201);
  expect(await notices(lee)).toEqual([expect.objectContaining({ title: 'Filter', detail: '3 left at Hall', actor: expect.objectContaining({ id: pat.userId }) })]);
  // The team in charge is enough.
  expect(await notices(a)).toHaveLength(0);
  ok(await a.post(`/parts/${filter}/restock`, { locationId: hall, quantity: 5 }));
  ok(await use(6), 201);
  expect(await notices(lee)).toHaveLength(2);
  // With nobody in charge, Administrators hear it.
  const orphan = await part({ stock: [{ locationId: hall, quantity: 2, minimum: 1 }] });
  ok(await pat.post(`/workorders/${wo.id}/parts`, { partId: orphan, locationId: hall, quantity: 1 }), 201);
  expect((await a.get('/notifications')).body.items.some((n: any) => n.type === 'low_stock' && n.path === `/parts/${orphan}`)).toBe(true);
});

test('nobody reaches the costs of another organization', async () => {
  const wo = await order();
  const filter = await part();
  const { id } = ok(await a.post(`/workorders/${wo.id}/time`, { minutes: 5 }), 201);
  for (const [method, path, body] of [
    ['GET', 'costs', undefined], ['POST', 'time', { minutes: 5 }], ['POST', 'parts', { partId: filter, locationId: hall, quantity: 1 }], ['POST', 'other', { description: 'x', amountCents: 1 }],
    ['PATCH', `time/${id}`, { minutes: 6 }], ['DELETE', `time/${id}`, undefined], ['POST', 'timer/start', {}], ['POST', 'timer/stop', {}],
  ] as const) expect([path, (await outsider.send(method, `/workorders/${wo.id}/${path}`, body)).status]).toEqual([path, 404]);
  const theirs = ok(await outsider.post('/workorders', { title: 'Theirs' }), 201);
  expect((await outsider.post(`/workorders/${theirs.id}/parts`, { partId: filter, locationId: hall, quantity: 1 })).status).toBe(422);
  // An entry is only reached through its own work order.
  const another = await order();
  expect((await a.del(`/workorders/${another.id}/time/${id}`)).status).toBe(404);
});

test('a timer stops when its person can no longer open the work', async () => {
  const limited = await addMember(t, a.orgId, 'full_user', { name: 'Limited' });
  await t.db.update(memberships).set({ visibility: 'limited' }).where(eq(memberships.id, limited.membershipId));
  const wo = await order({ assigneeIds: [limited.userId] });
  ok(await limited.post(`/workorders/${wo.id}/timer/start`));
  ok(await pat.post(`/workorders/${wo.id}/timer/start`));
  const { version } = ok(await a.get(`/workorders/${wo.id}`));
  ok(await a.patch(`/workorders/${wo.id}`, { version, assigneeIds: [] }));
  const running = Object.fromEntries((await costs(wo.id)).time.map((x: any) => [x.person.name, x.running]));
  expect(running).toEqual({ Limited: false, Pat: true });
});
