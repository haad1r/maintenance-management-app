import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let admin: Client;
beforeAll(async () => {
  t = await testApp();
  admin = await makeOrg(t);
});
afterAll(() => t?.close());

test('an Administrator changes settings; a stale change is refused', async () => {
  const before = (await admin.get('/org')).body;
  expect(before).toMatchObject({ name: 'Alpha Center', timeZone: 'America/New_York', currency: 'USD', defaultVisibility: 'full' });
  const res = await admin.patch('/org', { version: before.version, name: 'Beta', timeZone: 'America/Chicago', defaultVisibility: 'limited' });
  expect(res.body).toMatchObject({ name: 'Beta', timeZone: 'America/Chicago', defaultVisibility: 'limited' });
  expect((await admin.patch('/org', { version: before.version, name: 'Late' })).status).toBe(409);
});

test.each([[{ timeZone: 'Mars/Base' }], [{ currency: 'XXX1' }], [{ name: ' ' }], [{ dateFormat: 'whenever' }]])('refuses %j', async (patch) => {
  const { version } = (await admin.get('/org')).body;
  expect((await admin.patch('/org', { version, ...patch })).status).toBe(422);
});

test('the organization default visibility applies unless a person has their own', async () => {
  const { version } = (await admin.get('/org')).body;
  await admin.patch('/org', { version, defaultVisibility: 'limited' });
  const p = await addMember(t, admin.orgId);
  const q = await addMember(t, admin.orgId, 'full_user', { visibility: 'full' });
  expect((await p.get('/me')).body.visibility).toBe('limited');
  expect((await q.get('/me')).body.visibility).toBe('full');
  expect((await admin.get('/me')).body.visibility).toBe('full');
});

test('a Full User cannot change settings, and another organization changes only its own', async () => {
  const p = await addMember(t, admin.orgId);
  expect((await p.patch('/org', { version: 1, name: 'Mine' })).status).toBe(403);
  const other = await makeOrg(t, 'Other');
  await other.patch('/org', { version: 1, name: 'Other renamed' });
  expect((await admin.get('/org')).body.name).not.toBe('Other renamed');
});
