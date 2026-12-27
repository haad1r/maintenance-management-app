import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let b: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
});
afterAll(() => t?.close());

const make = async (body: Record<string, unknown>, c = a) => {
  const res = await c.post('/assets', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const filtered = async (...filters: object[]) =>
  (await a.get(`/assets?limit=100&filter=${encodeURIComponent(JSON.stringify(filters))}`)).body.items?.map((x: any) => x.name);

test('an asset keeps every field', async () => {
  const loc = (await a.post('/locations', { name: 'Plant room' })).body;
  const team = (await a.post('/teams', { name: 'HVAC' })).body;
  const vendor = (await a.post('/vendors', { name: 'Cool Co' })).body;
  const pic = (await upload(t, a, 'p.png', await png())).body;
  const asset = await make({
    name: 'Chiller', types: ['HVAC'], pictures: [pic.id], locationId: loc.id, criticality: 'critical', description: 'Roof unit',
    year: 2019, manufacturer: 'Frosty', model: 'F-1', serialNumber: 'SN9', teamIds: [team.id], vendorIds: [vendor.id], code: 'CH-1',
  });
  expect(asset).toMatchObject({
    name: 'Chiller', types: ['HVAC'], criticality: 'critical', year: 2019, manufacturer: 'Frosty', model: 'F-1', serialNumber: 'SN9', code: 'CH-1',
    location: { name: 'Plant room' }, teams: [{ name: 'HVAC' }], vendors: [{ name: 'Cool Co' }], parent: null,
  });
  expect(asset.pictures[0].id).toBe(pic.id);
  expect((await a.get(`/vendors/${vendor.id}`)).body.assets[0].name).toBe('Chiller');
});

test('a new asset starts online with one event', async () => {
  const asset = await make({ name: 'Pump' });
  expect(asset.status).toEqual({ status: 'online', downtimeType: null, reason: null });
  const history = (await a.get(`/assets/${asset.id}/status`)).body;
  expect(history.total).toBe(1);
  expect(history.items[0]).toMatchObject({ status: 'online', by: { id: a.userId } });
});

test('offline needs a downtime type; leaving offline clears it; a repeat adds nothing', async () => {
  const asset = await make({ name: 'Lift' });
  const set = (body: object) => a.post(`/assets/${asset.id}/status`, body);
  expect((await set({ status: 'offline' })).status).toBe(422);
  const off = await set({ status: 'offline', downtimeType: 'unplanned', reason: 'Motor', note: 'Smoke' });
  expect(off.body.status).toEqual({ status: 'offline', downtimeType: 'unplanned', reason: 'Motor' });
  await set({ status: 'offline', downtimeType: 'unplanned', reason: 'Motor' });
  expect((await a.get(`/assets/${asset.id}/status`)).body.total).toBe(2);
  await set({ status: 'offline', downtimeType: 'planned', reason: 'Service' });
  const on = await set({ status: 'online', downtimeType: 'planned', reason: 'ignored' });
  expect(on.body.status).toEqual({ status: 'online', downtimeType: null, reason: null });
  const { items } = (await a.get(`/assets/${asset.id}/status`)).body;
  expect(items.map((i: any) => i.status)).toEqual(['online', 'offline', 'offline', 'online']);
  expect(items[2].note).toBe('Smoke');
});

test('a status change does not make an open edit form stale', async () => {
  const asset = await make({ name: 'Fan' });
  await a.post(`/assets/${asset.id}/status`, { status: 'do_not_track' });
  expect((await a.patch(`/assets/${asset.id}`, { version: asset.version, name: 'Big fan' })).status).toBe(200);
});

test('a stale edit changes nothing', async () => {
  const asset = await make({ name: 'Boiler', manufacturer: 'Hot' });
  await a.patch(`/assets/${asset.id}`, { version: 1, name: 'Boiler 2' });
  const late = await a.patch(`/assets/${asset.id}`, { version: 1, name: 'Boiler 3', manufacturer: 'Cold' });
  expect(late.body.error.code).toBe('stale');
  expect((await a.get(`/assets/${asset.id}`)).body).toMatchObject({ name: 'Boiler 2', manufacturer: 'Hot', version: 2 });
});

test('filtering by a location includes its sub-locations', async () => {
  const site = (await a.post('/locations', { name: 'Site' })).body;
  const floor = (await a.post('/locations', { name: 'Site floor', parentId: site.id })).body;
  const room = (await a.post('/locations', { name: 'Site room', parentId: floor.id })).body;
  await make({ name: 'At room', locationId: room.id });
  await make({ name: 'At site', locationId: site.id });
  expect(await filtered({ field: 'location', op: 'in', values: [site.id] })).toEqual(['At room', 'At site']);
  expect(await filtered({ field: 'location', op: 'in', values: [floor.id] })).toEqual(['At room']);
  const outside = await filtered({ field: 'location', op: 'not_in', values: [site.id] });
  expect(outside).not.toContain('At room');
  expect(outside).toContain('Pump');
});

test('the other filters', async () => {
  const x = await make({ name: 'Filter me', criticality: 'important', manufacturer: 'UniqueCo', types: ['Odd'] });
  await a.post(`/assets/${x.id}/status`, { status: 'offline', downtimeType: 'planned', reason: 'Upgrade' });
  for (const f of [
    { field: 'criticality', values: ['important'] },
    { field: 'manufacturer', values: ['UniqueCo'] },
    { field: 'types', values: ['Odd'] },
    { field: 'downtimeReason', values: ['Upgrade'] },
    { field: 'asset', values: [x.id] },
  ]) {
    expect(await filtered({ op: 'in', ...f }), f.field).toEqual(['Filter me']);
  }
  expect(await filtered({ field: 'status', op: 'in', values: ['offline'] }, { field: 'downtimeType', op: 'in', values: ['planned'] })).toEqual(['Filter me']);
  expect(await filtered({ field: 'status', op: 'in', values: ['sideways'] })).toBeUndefined();
});

test('assets cannot contain themselves, and codes are shared with locations', async () => {
  const top = await make({ name: 'Top' });
  const sub = await make({ name: 'Sub', parentId: top.id });
  expect((await a.patch(`/assets/${top.id}`, { version: 1, parentId: sub.id })).status).toBe(422);
  await a.post('/locations', { name: 'Has code', code: 'SHARED' });
  expect((await a.post('/assets', { name: 'Same code', code: 'SHARED' })).status).toBe(422);
  expect((await a.del(`/assets/${top.id}`)).status).toBe(422);
  expect((await a.del(`/assets/${top.id}`, { children: 'reparent' })).status).toBe(200);
  expect((await a.get(`/assets/${sub.id}`)).body.parent).toBeNull();
});

test.each([{ year: 1200 }, { criticality: 'huge' }, { types: [''] }, { name: '' }])('refuses %j', async (bad) => {
  expect((await a.post('/assets', { name: 'Bad', ...bad })).status).toBe(422);
});

test('another organization and people without permission are refused', async () => {
  const asset = await make({ name: 'Ours' });
  const foreignLoc = (await b.post('/locations', { name: 'Theirs' })).body;
  expect((await a.post('/assets', { name: 'Bad', locationId: foreignLoc.id })).status).toBe(422);
  expect((await b.get(`/assets/${asset.id}`)).status).toBe(404);
  expect((await b.get(`/assets/${asset.id}/status`)).status).toBe(404);
  expect((await b.patch(`/assets/${asset.id}`, { version: 1, name: 'x' })).status).toBe(404);
  expect((await b.post(`/assets/${asset.id}/status`, { status: 'do_not_track' })).status).toBe(404);
  expect((await b.del(`/assets/${asset.id}`)).status).toBe(404);
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.post(`/assets/${asset.id}/status`, { status: 'do_not_track' })).status).toBe(403);
  expect((await requester.get(`/assets/${asset.id}`)).status).toBe(403);
});
