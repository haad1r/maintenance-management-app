import { afterAll, beforeAll, expect, test } from 'vitest';
import { makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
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

test('a category has an icon and colour, or a picture', async () => {
  const c = (await a.post('/categories', { name: 'Electrical', icon: 'zap', colour: 'yellow' })).body;
  expect(c).toMatchObject({ name: 'Electrical', icon: 'zap', colour: 'yellow', pictureUrl: null });
  const pic = (await upload(t, a, 'c.png', await png())).body;
  const changed = await a.patch(`/categories/${c.id}`, { version: 1, pictureId: pic.id });
  expect(changed.body.pictureUrl).toBe(pic.thumbnailUrl);
  expect((await a.patch(`/categories/${c.id}`, { version: 1, name: 'Late' })).status).toBe(409);
});

test('unknown icons and duplicate names are refused', async () => {
  expect((await a.post('/categories', { name: 'Odd', icon: '../../etc' })).status).toBe(422);
  await a.post('/categories', { name: 'Safety' });
  expect((await a.post('/categories', { name: 'SAFETY' })).status).toBe(422);
});

test('delete and the other organization', async () => {
  const c = (await a.post('/categories', { name: 'Brief' })).body;
  expect((await b.get(`/categories/${c.id}`)).status).toBe(404);
  expect((await b.patch(`/categories/${c.id}`, { version: 1, name: 'x' })).status).toBe(404);
  expect((await b.del(`/categories/${c.id}`)).status).toBe(404);
  expect((await a.del(`/categories/${c.id}`)).status).toBe(200);
  expect((await a.get('/categories?q=brief')).body.total).toBe(0);
});
