import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { notifications } from '../../src/server/db/schema/notifications';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let staff: Client;
let requester: Client;
let hall: string;
let boiler: string;
let meter: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t);
  staff = await addMember(t, a.orgId, 'full_user', { name: 'Sam Staff' });
  requester = await addMember(t, a.orgId, 'requester');
  hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
});
// A Tuesday morning there.
beforeEach(async () => {
  t.clock.set('2026-12-15T15:00:00Z');
  boiler = ok(await a.post('/assets', { name: 'Boiler', locationId: hall }), 201).id;
  meter = ok(await a.post('/meters', { name: 'Run hours', unit: 'hours', assetId: boiler }), 201).id;
});
afterAll(() => t?.close());

const ORDER = { kind: 'create_workorder', title: 'Service the boiler' };
const above = (value = 100, id = meter) => ({ meterId: id, when: 'above', value });
const make = async (more: object = {}, c = a) => ok(await c.post('/automations', { name: 'Service when due', triggers: [above()], actions: [ORDER], ...more }), 201);
const read = async (value: number, more: object = {}, id = meter) => ok(await staff.post(`/meters/${id}/readings`, { value, ...more }), 201);
const runs = async (id: string) => ok(await a.get(`/automations/${id}/runs`)).items;
const orders = async () => ok(await a.get(`/workorders?sort=number:asc&filter=${encodeURIComponent(JSON.stringify([{ field: 'asset', op: 'in', values: [boiler] }]))}`)).items;

test('a reading over the limit makes a work order for the asset and its place', async () => {
  const auto = await make({ description: 'Every 100', actions: [{ ...ORDER, description: 'Change the filter.', priority: 'high', assigneeIds: [staff.userId], dueInDays: 3 }] });
  expect(auto).toMatchObject({ enabled: true, throttleHours: null, conditions: [], lastRun: null, meters: [{ id: meter, name: 'Run hours', unit: 'hours', asset: { name: 'Boiler' } }] });
  await read(100);
  expect(await orders()).toEqual([]);
  expect(await runs(auto.id)).toEqual([]);
  await read(100.5);
  const [wo, ...others] = await orders();
  expect(others).toEqual([]);
  expect(wo).toMatchObject({ title: 'Service the boiler', priority: 'high', asset: { id: boiler }, location: { id: hall }, dueDate: '2026-12-18', assignees: [{ id: staff.userId }], createdBy: null, automation: { id: auto.id, name: 'Service when due', deleted: false } });
  expect(wo.description).toBe('Change the filter.\n\nRun hours: 100.5 hours');
  expect(await runs(auto.id)).toMatchObject([{ outcome: 'ran', value: 100.5, meter: { name: 'Run hours' }, results: [{ kind: 'create_workorder', ok: true, ref: { type: 'workorder', id: wo.id, number: wo.number } }] }]);
  // Whoever took the reading did not make the work, so they are told that it is theirs.
  const told = await t.db.select().from(notifications).where(eq(notifications.subjectId, wo.id));
  expect(told).toMatchObject([{ userId: staff.userId, type: 'assigned', actorId: null }]);
  expect(ok(await a.get(`/automations/${auto.id}`)).lastRun).toMatchObject({ outcome: 'ran' });
});

test('it runs at most once per reading, but a corrected one can still set it off', async () => {
  const auto = await make();
  const r = await read(50);
  ok(await staff.patch(`/meters/${meter}/readings/${r.id}`, { value: 150 }));
  ok(await staff.patch(`/meters/${meter}/readings/${r.id}`, { value: 160 }));
  ok(await staff.patch(`/meters/${meter}/readings/${r.id}`, { note: 'Checked' }));
  expect(await orders()).toHaveLength(1);
  expect(await runs(auto.id)).toHaveLength(1);
  await read(170);
  expect(await orders()).toHaveLength(2);
});

test('a reading from before the last one, or one that comes last again, sets nothing off', async () => {
  await read(10);
  const last = await read(20, {});
  await make({ triggers: [{ meterId: meter, when: 'any' }] });
  await read(500, { at: '2026-12-14T15:00:00Z' });
  ok(await staff.del(`/meters/${meter}/readings/${last.id}`));
  expect(await orders()).toEqual([]);
});

test('a pause holds it back, says so, and ends', async () => {
  const auto = await make({ throttleHours: 24 });
  await read(150);
  t.clock.advance(23 * 3600_000);
  await read(160);
  expect(await orders()).toHaveLength(1);
  expect((await runs(auto.id))[0]).toMatchObject({ outcome: 'skipped', reason: 'It ran less than 24 hours before.', results: [] });
  t.clock.advance(3600_000);
  await read(170);
  expect(await orders()).toHaveLength(2);
});

test('conditions must hold, and what did not is said', async () => {
  const auto = await make({ conditions: [{ kind: 'asset_status', is: ['online'] }, { kind: 'hours', weekdays: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' }] });
  t.clock.set('2026-12-15T23:30:00Z');
  await read(150);
  expect((await runs(auto.id))[0]).toMatchObject({ outcome: 'skipped', reason: 'It was outside the chosen days and hours.' });
  t.clock.set('2026-12-16T15:00:00Z');
  ok(await a.post(`/assets/${boiler}/status`, { status: 'offline', downtimeType: 'planned' }));
  await read(160);
  expect((await runs(auto.id))[0]).toMatchObject({ outcome: 'skipped', reason: 'The asset was Offline.' });
  ok(await a.post(`/assets/${boiler}/status`, { status: 'online' }));
  await read(170);
  expect((await runs(auto.id))[0]).toMatchObject({ outcome: 'ran' });
  expect(await orders()).toHaveLength(1);
});

test('requests, asset status and notifications', async () => {
  const auto = await make({
    actions: [
      { kind: 'create_request', title: 'Look at the boiler', priority: 'medium' },
      { kind: 'change_asset_status', status: 'offline', downtimeType: 'unplanned', reason: 'Too hot' },
      { kind: 'notify', userIds: [staff.userId, requester.userId], message: 'Shut the valve.' },
    ],
  });
  await read(150);
  const [request] = ok(await a.get('/requests')).items;
  expect(request).toMatchObject({ title: 'Look at the boiler', priority: 'medium', status: 'pending', asset: { id: boiler }, location: { id: hall }, createdBy: null });
  expect(ok(await a.get(`/assets/${boiler}`)).status).toEqual({ status: 'offline', downtimeType: 'unplanned', reason: 'Too hot' });
  // A requester cannot open meters.
  expect(await t.db.select().from(notifications).where(eq(notifications.subjectId, meter))).toMatchObject([{ userId: staff.userId, type: 'automation', title: 'Run hours: 150 hours', detail: 'Shut the valve.', path: `/meters/${meter}` }]);
  expect((await runs(auto.id))[0].results.map((r: any) => [r.kind, r.ok])).toEqual([['create_request', true], ['change_asset_status', true], ['notify', true]]);
});

test('an action that cannot be done is told, and the others and the reading stay', async () => {
  const plain = ok(await a.post('/meters', { name: 'Pressure', unit: 'psi', assetId: boiler }), 201);
  const auto = await make({ triggers: [above(100, plain.id)], actions: [{ kind: 'change_asset_status', status: 'offline', downtimeType: 'planned' }, ORDER] });
  ok(await a.patch(`/meters/${plain.id}`, { version: plain.version, assetId: null, locationId: hall }));
  await read(150, {}, plain.id);
  expect(ok(await a.get(`/meters/${plain.id}`)).last.value).toBe(150);
  const [run] = await runs(auto.id);
  expect(run).toMatchObject({ outcome: 'ran', results: [{ ok: false, message: 'The meter no longer belongs to an asset.' }, { ok: true }] });
  const wo = ok(await a.get(`/workorders/${run.results[1].ref.id}`));
  expect(wo).toMatchObject({ asset: null, location: { id: hall } });
});

test('people who left and deleted templates and teams are passed over', async () => {
  const leaver = await addMember(t, a.orgId);
  const team = ok(await a.post('/teams', { name: 'Night shift', members: [] }), 201);
  const template = ok(await a.post('/templates', { name: 'Yearly', description: 'From the template' }), 201);
  const auto = await make({ actions: [{ ...ORDER, templateId: template.id, assigneeIds: [leaver.userId, staff.userId], teamIds: [team.id] }, { kind: 'notify', userIds: [leaver.userId], message: 'Hello' }] });
  await read(150);
  expect((await orders())[0]).toMatchObject({ template: { name: 'Yearly' }, description: 'From the template\n\nRun hours: 150 hours' });
  ok(await a.post(`/people/${leaver.userId}/deactivate`));
  ok(await a.del(`/teams/${team.id}`));
  ok(await a.del(`/templates/${template.id}`));
  await read(160);
  const [run] = await runs(auto.id);
  expect(run.results).toMatchObject([{ ok: true, message: 'The template was deleted, so the work order was made without it.' }, { ok: false, message: 'Nobody who was chosen can be told any more.' }]);
  expect((await orders())[1]).toMatchObject({ template: null, assignees: [{ id: staff.userId }], teams: [] });
});

test('nobody sets up what they may not do themselves', async () => {
  const role = ok(await a.post('/roles', { name: 'Watchers', permissions: ['meter.view', 'automation.view', 'automation.create', 'automation.edit_any', 'workorder.create'] }), 201);
  const c = await addMember(t, a.orgId);
  ok(await a.patch(`/people/${c.userId}`, { version: 1, roleId: role.id }));
  const body = (actions: object[]) => ({ name: 'X', triggers: [above()], actions });
  expect((await c.post('/automations', body([{ kind: 'create_request', title: 'x' }]))).body.error.fields).toHaveProperty(['actions.0']);
  expect((await c.post('/automations', body([ORDER, { kind: 'change_asset_status', status: 'online' }]))).body.error.fields).toHaveProperty(['actions.1']);
  ok(await c.post('/automations', body([ORDER])), 201);
  const hidden = ok(await a.post('/templates', { name: 'Hidden' }), 201).id;
  expect((await c.post('/automations', body([{ ...ORDER, templateId: hidden }]))).body.error.fields).toHaveProperty(['actions.0.templateId']);
  // Nor change when somebody else's does it.
  const theirs = await make({ enabled: false, actions: [{ kind: 'change_asset_status', status: 'online' }] });
  expect((await c.patch(`/automations/${theirs.id}`, { version: theirs.version, triggers: [above(1)] })).status).toBe(422);
  expect((await c.post(`/automations/${theirs.id}/enabled`, { enabled: true })).status).toBe(422);
  expect((await requester.get('/automations')).status).toBe(403);
});

test('input is checked, with errors at the row they are about', async () => {
  const bad = async (more: object, field: string) => {
    const res = await a.post('/automations', { name: 'Bad', triggers: [above()], actions: [ORDER], ...more });
    expect(res.status, field).toBe(422);
    expect(Object.keys(res.body.error.fields)).toContain(field);
  };
  await bad({ triggers: [] }, 'triggers');
  await bad({ actions: [] }, 'actions');
  await bad({ triggers: [above(), { meterId: meter, when: 'above' }] }, 'triggers.1.value');
  await bad({ triggers: [{ meterId: meter, when: 'between', value: 5, upTo: 5 }] }, 'triggers.0.upTo');
  await bad({ conditions: [{ kind: 'hours', weekdays: [], from: '08:00', to: '17:00' }] }, 'conditions.0.weekdays');
  await bad({ conditions: [{ kind: 'asset_status', is: [] }] }, 'conditions.0.is');
  await bad({ actions: [{ kind: 'notify', message: 'x' }] }, 'actions.0.userIds');
  await bad({ actions: [{ kind: 'change_asset_status', status: 'offline' }] }, 'actions.0.downtimeType');
  await bad({ throttleHours: 0 }, 'throttleHours');
  const other = await makeOrg(t, 'Other');
  const theirs = ok(await other.post('/meters', { name: 'X', unit: 'C' }), 201).id;
  await bad({ triggers: [above(), above(1, theirs)] }, 'triggers.1.meterId');
  const loose = ok(await a.post('/meters', { name: 'Loose', unit: 'C' }), 201).id;
  await bad({ triggers: [above(1, loose)], actions: [{ kind: 'change_asset_status', status: 'online' }] }, 'actions.0');
  expect((await other.get('/automations')).body.total).toBe(0);
});

test('one that is off does nothing, and the list can be filtered', async () => {
  const auto = await make({ name: 'Off', enabled: false });
  await read(150);
  expect(await orders()).toEqual([]);
  const find = async (field: string, value: string) => ok(await a.get(`/automations?filter=${encodeURIComponent(JSON.stringify([{ field, op: 'in', values: [value] }, { field: 'meter', op: 'in', values: [meter] }]))}`)).items.map((x: any) => x.name);
  expect(await find('enabled', 'yes')).toEqual([]);
  expect(await find('enabled', 'no')).toEqual(['Off']);
  expect(await find('asset', boiler)).toEqual(['Off']);
  expect(await find('asset', hall)).toEqual([]);
  expect(ok(await a.post(`/automations/${auto.id}/enabled`, { enabled: true })).enabled).toBe(true);
  await read(160);
  expect(await orders()).toHaveLength(1);
  ok(await a.del(`/automations/${auto.id}`));
  await read(170);
  expect(await orders()).toHaveLength(1);
  expect((await orders())[0].automation).toMatchObject({ name: 'Off', deleted: true });
});
