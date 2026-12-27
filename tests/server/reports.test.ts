import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { memberships } from '../../src/server/db/schema/org';
import { roles } from '../../src/server/db/schema/roles';
import { ROLE_PRESETS, type Permission } from '../../src/shared/permissions';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t?.close());

const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const ask = (c: Client, measures: string, { by = 'time', range = DECEMBER as object, filter = [] as object[] } = {}) =>
  c.get(`/reports?measures=${measures}&by=${by}&range=${encodeURIComponent(JSON.stringify(range))}&filter=${encodeURIComponent(JSON.stringify(filter))}`);
const order = async (more: object = {}, c = a) => ok(await c.post('/workorders', { title: 'Work', ...more }), 201);
const done = async (id: string, c = a) => ok(await c.post(`/workorders/${id}/status`, { status: 'done' }));
const named = (body: any) => Object.fromEntries(body.rows.map((r: any) => [r.name, r.values]));
/** A fresh organization, so each test counts only its own work. */
const fresh = async (at = '2026-12-15T15:00:00Z') => {
  t.clock.set(at);
  a = await makeOrg(t);
};
async function withOnly(permissions: Permission[]): Promise<Client> {
  const c = await addMember(t, a.orgId);
  const [role] = await t.db.insert(roles).values({ organizationId: a.orgId, name: crypto.randomUUID(), permissions }).returning();
  await t.db.update(memberships).set({ roleId: role!.id }).where(eq(memberships.id, c.membershipId));
  return c;
}

test('work counts on the day it happened here, and the points add up to the total', async () => {
  await fresh('2026-12-01T04:59:00Z'); // still 30 November in New York
  await order();
  t.clock.set('2026-12-01T05:00:00Z');
  const first = await order();
  t.clock.set('2027-01-01T04:59:00Z'); // the last minute of December
  const last = await order();
  await done(first.id);
  t.clock.set('2027-01-01T05:00:00Z');
  await done(last.id);
  await order();
  const body = ok(await ask(a, 'created,completed'));
  expect(body).toMatchObject({ from: '2026-12-01', to: '2026-12-31', step: 'week', totals: { created: 2, completed: 1 }, rows: null, ignored: [] });
  expect(body.points.map((p: any) => [p.start, p.values.created, p.values.completed])).toEqual([
    ['2026-11-30', 1, 0], ['2026-12-07', 0, 0], ['2026-12-14', 0, 0], ['2026-12-21', 0, 0], ['2026-12-28', 1, 1],
  ]);
});

test('types, repeats, status and priority each add up to what was made', async () => {
  await fresh();
  await order({ workType: 'preventive', priority: 'high', dueDate: '2026-12-20', recurrence: { kind: 'weekly', every: 1, weekdays: [0] } });
  await done((await order({ priority: 'low' })).id);
  await order({ workType: 'other' });
  expect(ok(await ask(a, 'preventive,reactive,other,repeating,not_repeating,status_open,status_done,priority_none,priority_low,priority_high')).totals).toEqual({
    preventive: 1, reactive: 1, other: 1, repeating: 1, not_repeating: 2, status_open: 2, status_done: 1, priority_none: 1, priority_low: 1, priority_high: 1,
  });
});

test('work that is due is on time, done late or still overdue', async () => {
  await fresh();
  const onDay = await order({ dueDate: '2026-12-15' });
  const atNoon = await order({ dueDate: '2026-12-15', dueTime: '12:00' });
  await order({ dueDate: '2026-12-14' });
  await order({ dueDate: '2026-12-30' });
  t.clock.set('2026-12-16T04:59:00Z'); // 23:59 on the 15th
  await done(onDay.id);
  await done(atNoon.id);
  expect(ok(await ask(a, 'on_time,late,overdue')).totals).toEqual({ on_time: 1, late: 1, overdue: 1 });
});

test('work of several teams counts once for each and once in all, and work of none is there too', async () => {
  await fresh();
  const team = async (name: string, memberIds: string[] = []) => ok(await a.post('/teams', { name, members: memberIds.map((userId) => ({ userId, isAdmin: false })) }), 201).id;
  const [grounds, hall, gone] = [await team('Grounds', [a.userId]), await team('Hall'), await team('Gone')];
  await order({ teamIds: [grounds, hall] });
  await order({ teamIds: [gone] });
  await order();
  ok(await a.del(`/teams/${gone}`));
  const body = ok(await ask(a, 'created', { by: 'team' }));
  expect(body.totals).toEqual({ created: 3 });
  expect(body.points).toBeNull();
  expect(named(body)).toEqual({ Grounds: { created: 1 }, Hall: { created: 1 }, Gone: { created: 1 }, None: { created: 1 } });
  expect(body.rows.find((r: any) => r.name === 'Grounds').members).toBe(1);
});

test('every split names its records', async () => {
  await fresh();
  const floor = ok(await a.post('/locations', { name: 'Floor' }), 201).id;
  const room = ok(await a.post('/locations', { name: 'Room', parentId: floor }), 201).id;
  const asset = ok(await a.post('/assets', { name: 'Boiler', types: ['Heating', 'Pump'] }), 201).id;
  const category = ok(await a.post('/categories', { name: 'Safety' }), 201).id;
  const vendor = ok(await a.post('/vendors', { name: 'Acme' }), 201).id;
  await order({ locationId: room, assetId: asset, categoryIds: [category], vendorIds: [vendor], assigneeIds: [a.userId] });
  const names = async (by: string) => Object.keys(named(ok(await ask(a, 'created', { by }))));
  expect(await names('location')).toEqual(['Room']);
  expect(await names('asset')).toEqual(['Boiler']);
  expect((await names('asset_type')).sort()).toEqual(['Heating', 'Pump']);
  expect(await names('category')).toEqual(['Safety']);
  expect(await names('vendor')).toEqual(['Acme']);
  expect(await names('user')).toEqual([expect.stringMatching(/^Admin/)]);
  // The filters are those of the work order list, so a floor includes its rooms.
  expect(ok(await ask(a, 'created', { filter: [{ field: 'location', op: 'in', values: [floor] }] })).totals).toEqual({ created: 1 });
  expect((await ask(a, 'created', { filter: [{ field: 'nonsense', op: 'in', values: ['x'] }] })).status).toBe(422);
});

test('averages are taken over the work, not over the weeks', async () => {
  await fresh('2026-12-01T15:00:00Z');
  const [one, two, three] = [await order(), await order(), await order({ workType: 'preventive' })];
  t.clock.advance(3600_000);
  await done(one.id);
  await done(two.id);
  t.clock.set('2026-12-15T15:00:00Z');
  await done(three.id);
  const body = ok(await ask(a, 'hours_to_complete,mttr'));
  expect(body.totals.hours_to_complete).toBeCloseTo((1 + 1 + 14 * 24) / 3, 5);
  expect(body.totals.mttr).toBe(1);
  expect(body.points[1].values).toEqual({ hours_to_complete: null, mttr: null });
});

test('time and costs count on their own day, rounded line by line, for whoever did the work', async () => {
  await fresh();
  const pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  const hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  const part = ok(await a.post('/parts', { name: 'Filter', unitCostCents: 15, stock: [{ locationId: hall, quantity: 10 }] }), 201).id;
  const wo = await order({ assigneeIds: [a.userId] });
  const time = (minutes: number, rateCents: number, workedOn: string, userId = pat.userId) => a.post(`/workorders/${wo.id}/time`, { minutes, rateCents, workedOn, userId });
  ok(await time(50, 3333, '2026-12-01'), 201); // 2777.5
  ok(await time(50, 3333, '2026-12-02'), 201);
  ok(await time(60, 1000, '2026-11-30'), 201);
  ok(await a.post(`/workorders/${wo.id}/parts`, { partId: part, locationId: hall, quantity: 0.1 }), 201); // 1.5
  ok(await a.post(`/workorders/${wo.id}/other`, { description: 'Permit', amountCents: 500 }), 201);
  const body = ok(await ask(a, 'hours_logged,labour_cost,parts_cost,other_cost,total_cost'));
  expect(body.totals).toEqual({ hours_logged: 100 / 60, labour_cost: 5556, parts_cost: 2, other_cost: 500, total_cost: 6058 });
  const byPerson = named(ok(await ask(a, 'hours_logged', { by: 'user' })));
  expect(byPerson).toEqual({ Pat: { hours_logged: 100 / 60 } });
  ok(await a.del(`/workorders/${wo.id}`));
  expect(ok(await ask(a, 'hours_logged,total_cost')).totals).toEqual({ hours_logged: 0, total_cost: 0 });
});

test('inspection answers are counted, and no others', async () => {
  await fresh();
  const field = (id: string, type: string) => ({ id, type, label: id, required: false });
  const procedure = ok(await a.post('/procedures', { name: 'Check', publish: true, items: [field('a', 'inspection'), field('b', 'inspection'), field('c', 'text')] }), 201).id;
  const wo = await order({ procedureId: procedure });
  for (const [id, value] of [['a', 'pass'], ['b', 'fail'], ['c', 'pass']]) ok(await a.put(`/workorders/${wo.id}/procedure/answers/${id}`, { value }));
  expect(ok(await ask(a, 'passed,flagged,failed')).totals).toEqual({ passed: 1, flagged: 0, failed: 1 });
});

test('requests are split by place, and say which filters do not fit them', async () => {
  await fresh();
  const hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  const request = async (more = {}) => ok(await a.post('/requests', { title: 'Leak', ...more }), 201).id;
  await request({ locationId: hall, priority: 'high' });
  ok(await a.post(`/requests/${await request()}/decline`, { reason: 'No' }));
  expect(ok(await ask(a, 'requested,req_pending,req_approved,req_declined')).totals).toEqual({ requested: 2, req_pending: 1, req_approved: 0, req_declined: 1 });
  expect(named(ok(await ask(a, 'requested', { by: 'location' })))).toEqual({ Hall: { requested: 1 }, None: { requested: 1 } });
  const filtered = ok(await ask(a, 'requested', { filter: [{ field: 'priority', op: 'in', values: ['high'] }, { field: 'status', op: 'in', values: ['open'] }] }));
  expect(filtered).toMatchObject({ totals: { requested: 1 }, ignored: ['status'] });
  expect((await ask(a, 'requested', { by: 'team' })).status).toBe(422);
});

test('nobody gets figures about what they may not see', async () => {
  await fresh();
  const wo = await order();
  ok(await a.post(`/workorders/${wo.id}/other`, { description: 'Permit', amountCents: 500 }), 201);
  const limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
  await order({}, limited);
  expect(ok(await ask(a, 'created')).totals).toEqual({ created: 2 });
  expect(ok(await ask(limited, 'created,total_cost')).totals).toEqual({ created: 1, total_cost: 0 });
  expect(ok(await ask(await makeOrg(t), 'created')).totals).toEqual({ created: 0 });
  const blind = await withOnly(ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view'));
  const seen = ok(await ask(blind, 'hours_logged,total_cost'));
  expect(seen.totals).toEqual({ hours_logged: 0 });
  expect(JSON.stringify(seen)).not.toContain('cost');
  expect((await ask(blind, 'total_cost')).status).toBe(403);
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await ask(requester, 'created')).status).toBe(403);
  expect((await ask(requester, 'created,requested')).status).toBe(403);
});

test('a range may be named, and odd ones are refused', async () => {
  await fresh();
  expect(ok(await ask(a, 'created', { range: { preset: 'last_7_weeks' } }))).toMatchObject({ from: '2026-10-27', to: '2026-12-15', step: 'week' });
  for (const range of [{ from: '2026-12-31', to: '2026-12-01' }, { from: '2000-01-01', to: '2026-12-01' }, { preset: 'someday' }, { from: 'x', to: 'y' }]) {
    expect((await ask(a, 'created', { range })).status, JSON.stringify(range)).toBe(422);
  }
  expect((await ask(a, 'created,nonsense')).status).toBe(422);
  expect((await ask(a, '')).status).toBe(422);
});

const recent = async (c: Client, search = '') => ok(await c.get(`/reports/activity${search}`));
const lines = (body: any) => body.items.map((e: any) => `${e.workOrder.title}: ${e.kind === 'comment' ? e.comment.body : e.verb}`);

test('recent activity lists what happened to the work one may see, newest first', async () => {
  await fresh();
  const limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
  const one = await order({ title: 'One', priority: 'high' });
  const two = await order({ title: 'Two' }, limited);
  ok(await a.post(`/workorders/${one.id}/comments`, { body: 'Ordered a part' }), 201);
  const gone = ok(await a.post(`/workorders/${one.id}/comments`, { body: 'Oops' }), 201);
  ok(await a.del(`/comments/${gone.comment.id}`));
  ok(await a.patch(`/workorders/${one.id}`, { version: one.version, title: 'One' , description: 'x' }));
  await done(one.id);
  expect(lines(await recent(a))).toEqual(['One: status_changed', 'One: updated', 'One: Ordered a part', 'Two: created', 'One: created']);
  expect(lines(await recent(limited))).toEqual(['Two: created']);
  expect(lines(await recent(a, '?comments=no&updates=no'))).toEqual(['One: status_changed', 'Two: created', 'One: created']);
  expect(lines(await recent(a, `?filter=${encodeURIComponent('[{"field":"priority","op":"in","values":["none"]}]')}`))).toEqual(['Two: created']);
  expect(await recent(a, '?limit=1&offset=1')).toMatchObject({ total: 5, items: [{ verb: 'updated' }] });
  expect((await recent(await makeOrg(t))).total).toBe(0);
  ok(await a.del(`/workorders/${two.id}`));
  ok(await a.del(`/workorders/${one.id}`));
  const after = await recent(a);
  expect(after.items[0]).toMatchObject({ verb: 'deleted', workOrder: { number: one.number, deleted: true } });
  expect(JSON.stringify(after)).not.toContain('Ordered a part');
  expect((await (await addMember(t, a.orgId, 'requester')).get('/reports/activity')).status).toBe(403);
});

const health = async (c: Client, { range = DECEMBER as object, filter = [] as object[] } = {}) =>
  ok(await c.get(`/reports/health?range=${encodeURIComponent(JSON.stringify(range))}&filter=${encodeURIComponent(JSON.stringify(filter))}`));

test('asset health follows the status history, up to now and no further', async () => {
  await fresh('2026-12-01T05:00:00Z'); // midnight in New York
  const hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  const asset = async (name: string, more = {}) => ok(await a.post('/assets', { name, ...more }), 201).id as string;
  const [boiler, fan] = [await asset('Boiler', { locationId: hall, criticality: 'critical', types: ['Heating'] }), await asset('Fan')];
  const set = async (id: string, at: string, body: object) => {
    t.clock.set(at);
    ok(await a.post(`/assets/${id}/status`, body));
  };
  await set(boiler, '2026-12-02T05:00:00Z', { status: 'offline', downtimeType: 'unplanned', reason: 'Leak' });
  await set(boiler, '2026-12-02T15:00:00Z', { status: 'online' });
  await set(boiler, '2026-12-03T05:00:00Z', { status: 'offline', downtimeType: 'planned', reason: 'Service' });
  await set(boiler, '2026-12-04T05:00:00Z', { status: 'online' });
  await set(fan, '2026-12-04T05:00:00Z', { status: 'do_not_track' });
  t.clock.set('2026-12-05T05:00:00Z');
  const wo = await order({ assetId: boiler });
  ok(await a.post(`/workorders/${wo.id}/time`, { minutes: 60, rateCents: 2000 }), 201);
  const body = await health(a);
  expect(body.now).toEqual({ online: 1, unplanned: 0, planned: 0, untracked: 1 });
  expect(body.assets[0]).toMatchObject({ name: 'Boiler', criticality: 'critical', location: { name: 'Hall' }, types: ['Heating'], unplanned: 10, planned: 24, failures: 1, labourCents: 2000, partsCents: 0 });
  expect(body.assets[0].availability).toBeCloseTo(((96 - 34) / 96) * 100, 5);
  expect(body.assets[1]).toMatchObject({ name: 'Fan', unplanned: 0, availability: 100 });
  expect(body.totals).toMatchObject({ unplanned: 10, planned: 24, failures: 1, mtbf: 62 + 72, mttr: 10 });
  expect(body.reasons).toEqual([{ reason: 'Leak', hours: 10, failures: 1 }]);
  expect(body.points.map((p: any) => p.unplanned)).toEqual([10, 0, 0, 0, 0]);
  expect(body.points[1].availability).toBeNull();
  const planned = await health(a, { filter: [{ field: 'downtimeType', op: 'in', values: ['planned'] }, { field: 'types', op: 'in', values: ['Heating'] }] });
  expect(planned).toMatchObject({ totals: { unplanned: 0, planned: 24, failures: 0 }, assets: [{ name: 'Boiler' }] });
  const short = await health(a, { range: { from: '2026-12-02', to: '2026-12-02' } });
  expect(short).toMatchObject({ step: 'day', totals: { unplanned: 10, planned: 0, mttr: 10 } });
  expect((await health(a, { range: { from: '2027-01-01', to: '2027-01-02' } })).totals).toEqual({ availability: null, planned: 0, unplanned: 0, failures: 0, mtbf: null, mttr: null });
  // No costs for those who may not see them, and nothing for anyone who may not see assets.
  const blind = await withOnly(ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view'));
  expect((await health(blind)).assets[0]).toMatchObject({ labourCents: null, partsCents: null });
  expect((await (await addMember(t, a.orgId, 'requester')).get('/reports/health?range={"preset":"last_7_days"}')).status).toBe(403);
  expect((await health(await makeOrg(t))).assets).toEqual([]);
});
