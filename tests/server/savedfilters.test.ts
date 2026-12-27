import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let p: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  p = await addMember(t, a.orgId);
});
afterAll(() => t?.close());

const filters = [{ field: 'status', op: 'in', values: ['offline'] }];

test('a saved filter can be listed by section, renamed and deleted', async () => {
  const made = await a.post('/saved-filters', { name: 'Broken', page: 'assets', filters, sort: 'name:desc' });
  expect(made.status).toBe(201);
  expect(made.body).toMatchObject({ name: 'Broken', page: 'assets', filters, sort: 'name:desc' });
  expect((await a.get('/saved-filters?page=vendors')).body.items).toEqual([]);
  expect((await a.patch(`/saved-filters/${made.body.id}`, { name: 'Out of service' })).body.name).toBe('Out of service');
  expect((await a.get('/saved-filters?page=assets')).body.items).toHaveLength(1);
  expect((await a.del(`/saved-filters/${made.body.id}`)).status).toBe(200);
  expect((await a.get('/saved-filters?page=assets')).body.items).toEqual([]);
});

test('saved filters are private to their owner', async () => {
  const { body } = await a.post('/saved-filters', { name: 'Mine', page: 'assets', filters, sort: null });
  expect((await p.get('/saved-filters?page=assets')).body.items).toEqual([]);
  expect((await p.patch(`/saved-filters/${body.id}`, { name: 'Stolen' })).status).toBe(404);
  expect((await p.del(`/saved-filters/${body.id}`)).status).toBe(404);
});

test.each([{ name: '' }, { page: 'nowhere' }, { filters: [{ field: 'x', op: 'explode' }] }])('refuses %j', async (bad) => {
  expect((await a.post('/saved-filters', { name: 'Ok', page: 'assets', filters, sort: null, ...bad })).status).toBe(422);
});
