import { afterAll, beforeAll, expect, test } from 'vitest';
import { USUAL_FIELDS } from '../../src/shared/contracts/portal';
import { addMember, Client, makeOrg, testApp, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
let full: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
  full = await addMember(t, a.orgId);
});
afterAll(() => t?.close());

const contact = { name: 'Chris Contact', role: 'Owner', email: 'chris@example.com', phone: '555-0100' };
const place = async (name: string, more = {}) => (await a.post('/locations', { name, ...more })).body;
const customer = async (name: string, more: object = { newLocation: true }) => (await a.post('/customers', { name, ...more })).body;
const filter = (field: string, id: string) => encodeURIComponent(JSON.stringify([{ field, op: 'in', values: [id] }]));

test('a customer has at least one location, contacts and notes', async () => {
  const shop = await place('Shop');
  const none = await a.post('/customers', { name: 'Nowhere' });
  expect(none.status).toBe(422);
  expect(none.body.error.fields.locationIds).toBeTruthy();
  const { status, body } = await a.post('/customers', { name: 'Cedar Hall', notes: 'Back door', contacts: [contact], locationIds: [shop.id] });
  expect(status).toBe(201);
  expect(body).toMatchObject({ name: 'Cedar Hall', notes: 'Back door', contacts: [contact], portals: [], assets: [] });
  expect(body.locations.map((l: any) => l.name)).toEqual(['Shop']);
  expect((await a.get('/customers?q=chris')).body.total).toBe(1);
  expect((await a.get(`/locations/${shop.id}`)).body.customer).toMatchObject({ id: body.id, name: 'Cedar Hall' });
  const emptied = await a.patch(`/customers/${body.id}`, { version: 1, locationIds: [] });
  expect(emptied.status).toBe(422);
  expect((await a.patch(`/customers/${body.id}`, { version: 1, notes: 'Front door' })).body.notes).toBe('Front door');
  expect((await a.patch(`/customers/${body.id}`, { version: 1, notes: 'Late' })).status).toBe(409);
});

test('a new location can be made along with it, by someone who may', async () => {
  const made = await customer('Maple House');
  expect(made.locations.map((l: any) => l.name)).toEqual(['Maple House']);
  expect((await a.get(`/locations/${made.locations[0].id}`)).body.customer.id).toBe(made.id);
});

test('only one thumbnail', async () => {
  const id = crypto.randomUUID();
  expect((await a.post('/customers', { name: 'X', newLocation: true, pictures: [id, crypto.randomUUID()] })).status).toBe(422);
});

test('a location belongs to one customer, and both sides know when it moves', async () => {
  const yard = await place('Yard');
  const first = await customer('First', { locationIds: [yard.id] });
  const second = await customer('Second', { locationIds: [yard.id], newLocation: true });
  expect(second.locations.map((l: any) => l.name)).toEqual(['Second', 'Yard']);
  const after = (await a.get(`/customers/${first.id}`)).body;
  expect(after.locations).toEqual([]);
  expect(after.version).toBe(2);
  const l = (await a.get(`/locations/${yard.id}`)).body;
  const back = (await a.patch(`/locations/${yard.id}`, { version: l.version, customerId: first.id })).body;
  expect(back.customer.name).toBe('First');
  expect((await a.get(`/customers/${second.id}`)).body).toMatchObject({ version: 2, locations: [{ name: 'Second' }] });
});

test('work takes its customer from its asset, then its location, unless it says otherwise', async () => {
  const one = await customer('One');
  const two = await customer('Two');
  const pump = (await a.post('/assets', { name: 'Pump', customerId: two.id })).body;
  expect(pump.customer.name).toBe('Two');
  const make = async (more: object) => (await a.post('/workorders', { title: 'Job', ...more })).body.customer?.name ?? null;
  const locationId = one.locations[0].id;
  expect(await make({ locationId })).toBe('One');
  expect(await make({ locationId, assetId: pump.id })).toBe('Two');
  expect(await make({ locationId, customerId: null })).toBeNull();
  expect(await make({ locationId, customerId: two.id })).toBe('Two');
  expect(await make({})).toBeNull();
  expect((await a.get(`/workorders?filter=${filter('customer', two.id)}`)).body.total).toBe(2);
  expect((await a.get(`/assets?filter=${filter('customer', two.id)}`)).body.total).toBe(1);
  expect((await a.get(`/locations?filter=${filter('customer', one.id)}`)).body.total).toBe(1);
  const history = await a.get(`/workorders/history?subjectType=customer&subjectId=${two.id}&from=2026-12-01&to=2026-12-31`);
  expect(history.body.weeks.reduce((n: number, w: any) => n + w.created, 0)).toBe(2);
  const parent = (await a.post('/workorders', { title: 'Big', customerId: one.id })).body;
  expect((await a.post('/workorders', { title: 'Small', parentId: parent.id })).body.customer.name).toBe('One');
});

test('a portal made for a customer shows only their places, and marks the work as theirs', async () => {
  const other = await place('Secret Annex');
  const mine = await place('Their Office');
  const room = await place('Their Cellar', { parentId: mine.id });
  const c = await customer('Portal Person', { locationIds: [mine.id], portal: true });
  expect(c.portals).toHaveLength(1);
  const { token, id } = c.portals[0];
  expect((await a.get(`/portals/${id}`)).body.customer.name).toBe('Portal Person');
  const guest = new Client(t.app);
  const shown = await guest.get(`/public/portals/${token}/choices/location`);
  expect(shown.body.items.map((i: any) => i.name).sort()).toEqual(['Their Cellar', 'Their Office']);
  expect((await guest.post(`/public/portals/${token}/requests`, { title: 'Leak', contact: 'pat@example.com', locationId: other.id })).status).toBe(422);
  expect((await guest.post(`/public/portals/${token}/requests`, { title: 'Leak', contact: 'pat@example.com', locationId: room.id })).status).toBeLessThan(300);
  const request = (await a.get('/requests')).body.items[0];
  const order = (await a.post('/workorders', { title: 'Leak', requestId: request.id })).body;
  expect(order.customer.name).toBe('Portal Person');

  await a.del(`/customers/${c.id}`);
  expect((await guest.get(`/public/portals/${token}`)).status).toBe(404);
  expect((await a.get(`/workorders/${order.id}`)).body.customer).toMatchObject({ name: 'Portal Person', deleted: true });
  expect((await a.get(`/locations/${mine.id}`)).body.customer).toBeNull();
});

test('only those who manage portals make or see one', async () => {
  expect((await full.post('/customers', { name: 'P', newLocation: true, portal: true })).status).toBe(403);
  const c = await customer('Q', { newLocation: true, portal: true });
  expect((await full.get(`/customers/${c.id}`)).body.portals).toEqual([]);
  const set = await a.post('/portals', { name: 'By hand', fields: USUAL_FIELDS, customerId: c.id });
  expect(set.body.customer.id).toBe(c.id);
});

test('roles and the other organization', async () => {
  const c = await customer('Ours');
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.get('/customers')).status).toBe(403);
  expect((await b.get(`/customers/${c.id}`)).status).toBe(404);
  expect((await b.patch(`/customers/${c.id}`, { version: 1, name: 'x' })).status).toBe(404);
  expect((await b.del(`/customers/${c.id}`)).status).toBe(404);
  expect((await b.post('/workorders', { title: 'x', customerId: c.id })).status).toBe(422);
  expect((await b.post('/locations', { name: 'x', customerId: c.id })).status).toBe(422);
  expect((await b.post('/customers', { name: 'x', locationIds: [c.locations[0].id] })).status).toBe(422);
});

test('customers can be exported, and are a column of the other lists', async () => {
  const rows = async (kind: string) => (await a.get(`/exports/rows?settings=${encodeURIComponent(JSON.stringify({ kind }))}`)).body;
  expect((await rows('customers')).columns.map((c: any) => c.key)).toContain('contacts');
  for (const kind of ['workorders', 'assets', 'locations']) expect((await rows(kind)).columns.map((c: any) => c.key)).toContain('customer');
});
