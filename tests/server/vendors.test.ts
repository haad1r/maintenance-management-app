import { afterAll, beforeAll, expect, test } from 'vitest';
import { makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
});
afterAll(() => t?.close());

const contact = { name: 'Chris Contact', role: 'Sales', email: 'chris@example.com', phone: '555-0100' };

test('a vendor keeps contacts, types and locations', async () => {
  const loc = (await a.post('/locations', { name: 'Shop' })).body;
  const { status, body } = await a.post('/vendors', { name: 'Acme', colour: 'teal', description: 'Lifts', types: ['Service', 'Parts'], contacts: [contact], locationIds: [loc.id] });
  expect(status).toBe(201);
  expect(body).toMatchObject({ name: 'Acme', colour: 'teal', types: ['Service', 'Parts'], contacts: [contact] });
  expect(body.locations[0].name).toBe('Shop');
  expect((await a.get('/vendors?q=chris')).body.total).toBe(1);
  const filter = encodeURIComponent(JSON.stringify([{ field: 'types', op: 'in', values: ['Parts'] }]));
  expect((await a.get(`/vendors?filter=${filter}`)).body.total).toBe(1);
});

test.each(['javascript:alert(1)', 'nope', 'a b@example.com'])('refuses the contact email %s', async (email) => {
  expect((await a.post('/vendors', { name: 'Bad', contacts: [{ ...contact, email }] })).status).toBe(422);
});

test('a contact needs a name or a way to reach them, not everything', async () => {
  expect((await a.post('/vendors', { name: 'Phone only', contacts: [{ phone: '555-0101' }] })).status).toBe(201);
  expect((await a.post('/vendors', { name: 'Empty', contacts: [{}] })).status).toBe(422);
});

test('edit, stale edit, delete and the other organization', async () => {
  const v = (await a.post('/vendors', { name: 'V' })).body;
  expect((await a.patch(`/vendors/${v.id}`, { version: 1, contacts: [contact] })).body.contacts).toHaveLength(1);
  expect((await a.patch(`/vendors/${v.id}`, { version: 1, name: 'Late' })).status).toBe(409);
  expect((await b.get(`/vendors/${v.id}`)).status).toBe(404);
  expect((await b.patch(`/vendors/${v.id}`, { version: 2, name: 'x' })).status).toBe(404);
  expect((await b.del(`/vendors/${v.id}`)).status).toBe(404);
  expect((await a.del(`/vendors/${v.id}`)).status).toBe(200);
  expect((await a.get(`/vendors/${v.id}`)).status).toBe(404);
});

test('a record still shows a vendor deleted after it was linked', async () => {
  const v = (await a.post('/vendors', { name: 'Old friend' })).body;
  const loc = (await a.post('/locations', { name: 'Linked', vendorIds: [v.id] })).body;
  await a.del(`/vendors/${v.id}`);
  const now = (await a.get(`/locations/${loc.id}`)).body;
  expect(now.vendors).toEqual([{ id: v.id, name: 'Old friend', deleted: true }]);
  const same = await a.patch(`/locations/${loc.id}`, { version: now.version, name: 'Still linked', vendorIds: [v.id] });
  expect(same.status).toBe(200);
  expect((await a.post('/locations', { name: 'New link', vendorIds: [v.id] })).status).toBe(422);
});
