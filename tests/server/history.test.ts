import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
});
afterAll(() => t?.close());

const history = async (c: Client, type: string, id: string, from = '2026-11-30', to = '2026-12-20') =>
  c.get(`/workorders/history?subjectType=${type}&subjectId=${id}&from=${from}&to=${to}`);

test('weeks start on Monday in the organization’s own time, with empty weeks shown', async () => {
  const floor = (await a.post('/locations', { name: 'Floor' })).body;
  const room = (await a.post('/locations', { name: 'Room', parentId: floor.id })).body;
  const category = (await a.post('/categories', { name: 'Cleaning' })).body;
  // Monday 14 December in UTC, but still Sunday evening in New York.
  t.clock.set('2026-12-14T03:00:00Z');
  const wo = (await a.post('/workorders', { title: 'One', locationId: room.id, categoryIds: [category.id] })).body;
  t.clock.set('2026-12-15T15:00:00Z');
  await a.post(`/workorders/${wo.id}/status`, { status: 'done' });
  const expected = [
    { start: '2026-11-30', created: 0, completed: 0 },
    { start: '2026-12-07', created: 1, completed: 0 },
    { start: '2026-12-14', created: 0, completed: 1 },
  ];
  expect((await history(a, 'location', room.id)).body.weeks).toEqual(expected);
  expect((await history(a, 'location', floor.id)).body.weeks).toEqual(expected);
  expect((await history(a, 'category', category.id)).body.weeks).toEqual(expected);
});

test('hidden work and other organizations are left out, and odd ranges refused', async () => {
  const asset = (await a.post('/assets', { name: 'Boiler' })).body;
  await a.post('/workorders', { title: 'Two', assetId: asset.id });
  const limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
  const total = (res: any) => res.body.weeks.reduce((n: number, w: any) => n + w.created, 0);
  expect(total(await history(a, 'asset', asset.id))).toBe(1);
  expect(total(await history(limited, 'asset', asset.id))).toBe(0);
  expect(total(await history(b, 'asset', asset.id))).toBe(0);
  expect((await history(a, 'asset', asset.id, '2026-12-20', '2026-12-01')).status).toBe(422);
  expect((await history(a, 'asset', asset.id, '2020-01-01', '2026-12-01')).status).toBe(422);
  expect((await history(a, 'person', asset.id)).status).toBe(422);
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await history(requester, 'asset', asset.id)).status).toBe(403);
});

test('types already in use are offered again, from this organization only', async () => {
  await a.post('/assets', { name: 'P1', types: ['Pump', 'HVAC'] });
  await a.post('/assets', { name: 'P2', types: ['Pump'], manufacturer: 'Acme' });
  const gone = (await a.post('/assets', { name: 'P3', types: ['Gone'] })).body;
  await a.del(`/assets/${gone.id}`);
  await a.post('/vendors', { name: 'V', types: ['Plumber'] });
  await b.post('/assets', { name: 'X', types: ['Secret'] });
  expect((await a.get('/choices/asset_types')).body.items).toEqual(['HVAC', 'Pump']);
  expect((await a.get('/choices/manufacturers')).body.items).toEqual(['Acme']);
  expect((await a.get('/choices/vendor_types')).body.items).toEqual(['Plumber']);
  expect((await a.get('/choices/passwords')).status).toBe(422);
  expect((await (await addMember(t, a.orgId, 'requester')).get('/choices/asset_types')).status).toBe(403);
});

test('locations can be found by an asset placed there', async () => {
  const shed = (await a.post('/locations', { name: 'Shed' })).body;
  const mower = (await a.post('/assets', { name: 'Mower', locationId: shed.id })).body;
  const find = async (filter: object) => (await a.get(`/locations?filter=${encodeURIComponent(JSON.stringify([filter]))}`)).body.items.map((l: any) => l.name);
  expect(await find({ field: 'asset', op: 'in', values: [mower.id] })).toEqual(['Shed']);
  expect(await find({ field: 'asset', op: 'is_not_empty' })).toEqual(['Shed']);
});
