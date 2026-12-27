import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
let hall: string;
let closet: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
  hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  closet = ok(await a.post('/locations', { name: 'Closet', parentId: hall }), 201).id;
});
afterAll(() => t?.close());

const make = async (more: object = {}) => ok(await a.post('/parts', { name: 'Air filter', ...more }), 201);
const find = async (filter: object[], c = a) => ok(await c.get(`/parts?filter=${encodeURIComponent(JSON.stringify(filter))}`)).items.map((p: any) => p.name);

test('a part keeps its details, its links and what is in stock where', async () => {
  const asset = ok(await a.post('/assets', { name: 'Air handler' }), 201);
  const vendor = ok(await a.post('/vendors', { name: 'Filter Shop' }), 201);
  const team = ok(await a.post('/teams', { name: 'Cooling', members: [] }), 201);
  const part = await make({
    description: '20 by 25', code: 'FILTER-1', types: ['Consumable'], unitCostCents: 1299, leadTimeDays: 5, assetIds: [asset.id], teamIds: [team.id], vendorIds: [vendor.id],
    stock: [{ locationId: hall, area: 'Shelf 2', quantity: 4, minimum: 2, maximum: 10 }, { locationId: closet, quantity: 1.5 }],
  });
  expect(part).toMatchObject({
    name: 'Air filter', code: 'FILTER-1', types: ['Consumable'], unitCostCents: 1299, leadTimeDays: 5, quantity: 5.5, needsRestock: false,
    assets: [{ name: 'Air handler' }], vendors: [{ name: 'Filter Shop' }],
    stock: [{ location: { name: 'Hall' }, area: 'Shelf 2', quantity: 4, minimum: 2, maximum: 10, needsRestock: false }, { location: { name: 'Closet' }, area: '', quantity: 1.5, minimum: null, maximum: null }],
  });
  expect(part.teams).toHaveLength(1);
  // Both sides show the link, and can change it.
  const before = ok(await a.get(`/assets/${asset.id}`));
  expect(before.parts).toEqual([{ id: part.id, name: 'Air filter', deleted: false }]);
  ok(await a.patch(`/assets/${asset.id}`, { version: before.version, partIds: [] }));
  expect(ok(await a.get(`/parts/${part.id}`)).assets).toEqual([]);
  const shop = ok(await a.get(`/vendors/${vendor.id}`));
  expect(shop.parts).toHaveLength(1);
  ok(await a.patch(`/vendors/${vendor.id}`, { version: shop.version, partIds: [] }));
  expect(ok(await a.get(`/parts/${part.id}`)).vendors).toEqual([]);
});

test('input is checked, and errors point at the row they are about', async () => {
  const bad = async (more: object, field: string) => {
    const res = await a.post('/parts', { name: 'Bad', ...more });
    expect(res.status, field).toBe(422);
    expect(Object.keys(res.body.error.fields)).toContain(field);
  };
  await bad({ stock: [{ locationId: hall }, { locationId: hall }] }, 'stock.1.locationId');
  await bad({ stock: [{ locationId: hall, minimum: 5, maximum: 2 }] }, 'stock.0.maximum');
  await bad({ stock: [{ locationId: hall, quantity: 1.2345 }] }, 'stock.0.quantity');
  await bad({ stock: [{ locationId: hall, quantity: -1 }] }, 'stock.0.quantity');
  await bad({ unitCostCents: 1.5 }, 'unitCostCents');
  const elsewhere = ok(await b.post('/locations', { name: 'Other' }), 201).id;
  await bad({ stock: [{ locationId: elsewhere }] }, 'stock');
});

test('a code belongs to one location, asset or part, and is free again after deleting', async () => {
  const first = await make({ name: 'One', code: 'SAME' });
  expect((await a.post('/parts', { name: 'Two', code: 'SAME' })).body.error.fields).toHaveProperty('code');
  expect((await a.post('/assets', { name: 'Two', code: 'SAME' })).status).toBe(422);
  ok(await a.del(`/parts/${first.id}`));
  await make({ name: 'Two', code: 'SAME' });
});

test('editing changes limits and places, but never how many there are', async () => {
  const part = await make({ name: 'Bulb', stock: [{ locationId: hall, quantity: 3 }] });
  const url = `/parts/${part.id}`;
  const now = ok(await a.patch(url, { version: part.version, stock: [{ locationId: hall, minimum: 5 }, { locationId: closet, quantity: 2, area: 'Box' }] }));
  expect(now).toMatchObject({ quantity: 5, needsRestock: true, stock: [{ quantity: 3, minimum: 5, needsRestock: true }, { quantity: 2, area: 'Box' }] });
  // A number typed before someone else took one must not bring it back.
  const counted = await a.patch(url, { version: now.version, stock: [{ locationId: hall, quantity: 9 }, { locationId: closet }] });
  expect(counted.status).toBe(422);
  expect(counted.body.error.fields).toHaveProperty('stock.0.quantity');
  // A place with something in it stays until it is empty.
  expect((await a.patch(url, { version: now.version, stock: [{ locationId: hall }] })).body.error.message).toContain('Closet');
  ok(await a.post(`${url}/adjust`, { locationId: closet, quantity: 0 }));
  expect(ok(await a.patch(url, { version: now.version, stock: [{ locationId: hall }] })).stock).toHaveLength(1);
  expect((await a.patch(url, { version: now.version, name: 'Late' })).status).toBe(409);
});

test('parts are found by need, type, place, area and links', async () => {
  const asset = ok(await a.post('/assets', { name: 'Pump' }), 201);
  await make({ name: 'Seal', types: ['Spare'], assetIds: [asset.id], stock: [{ locationId: closet, area: 'Drawer', quantity: 1, minimum: 1 }] });
  await make({ name: 'Grease', types: ['Spare'], stock: [{ locationId: closet, quantity: 3, minimum: 1 }] });
  expect(await find([{ field: 'needsRestock', op: 'in', values: ['yes'] }, { field: 'types', op: 'in', values: ['Spare'] }])).toEqual(['Seal']);
  expect(await find([{ field: 'needsRestock', op: 'in', values: ['no'] }, { field: 'types', op: 'in', values: ['Spare'] }])).toEqual(['Grease']);
  // A place counts with everything inside it.
  expect(await find([{ field: 'location', op: 'in', values: [hall] }])).toEqual(expect.arrayContaining(['Seal', 'Grease']));
  expect(await find([{ field: 'location', op: 'not_in', values: [hall] }])).not.toContain('Seal');
  expect(await find([{ field: 'area', op: 'in', values: ['Drawer'] }])).toEqual(['Seal']);
  expect(await find([{ field: 'asset', op: 'in', values: [asset.id] }])).toEqual(['Seal']);
  expect(ok(await a.get('/choices/part_types')).items).toContain('Spare');
  expect(ok(await a.get('/choices/part_areas')).items).toContain('Drawer');
  expect(ok(await a.get('/parts?q=grea')).total).toBe(1);
});

test('permissions, costs and other organizations', async () => {
  const part = await make({ name: 'Costly', unitCostCents: 5000 });
  const url = `/parts/${part.id}`;
  for (const res of [await b.get(url), await b.patch(url, { version: 1, name: 'x' }), await b.del(url), await b.post(`${url}/adjust`, { locationId: hall, quantity: 1 }), await b.get(`${url}/moves`)]) expect(res.status).toBe(404);
  const asker = await addMember(t, a.orgId, 'requester');
  expect((await asker.get('/parts')).status).toBe(403);
  const helper = await addMember(t, a.orgId, 'full_user');
  const role = ok(await a.post('/roles', { name: 'No costs', permissions: ['part.view', 'part.edit_any'] }), 201);
  const people = ok(await a.get('/people?limit=100')).items;
  const member = people.find((p: any) => p.userId === helper.userId || p.id === helper.userId);
  ok(await a.patch(`/people/${member.membershipId ?? member.id}`, { version: member.version, roleId: role.id }));
  const seen = ok(await helper.get(url));
  expect(seen.unitCostCents).toBeNull();
  expect((await helper.patch(url, { version: seen.version, unitCostCents: null })).status).toBe(403);
  ok(await helper.patch(url, { version: seen.version, name: 'Still costly' }));
  expect(ok(await a.get(url)).unitCostCents).toBe(5000);
});

test('a place with parts in it is not deleted by accident', async () => {
  const shed = ok(await a.post('/locations', { name: 'Shed' }), 201);
  const box = ok(await a.post('/locations', { name: 'Box', parentId: shed.id }), 201);
  const part = await make({ name: 'Rope', stock: [{ locationId: box.id, quantity: 2 }] });
  for (const res of [await a.del(`/locations/${box.id}`), await a.del(`/locations/${shed.id}`, { children: 'delete' })]) {
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('Rope');
  }
  expect((await a.get(`/locations/${shed.id}`)).status).toBe(200);
  ok(await a.post(`/parts/${part.id}/adjust`, { locationId: box.id, quantity: 0 }));
  ok(await a.del(`/locations/${shed.id}`, { children: 'delete' }));
  expect(ok(await a.get(`/parts/${part.id}`)).stock).toEqual([]);
});
