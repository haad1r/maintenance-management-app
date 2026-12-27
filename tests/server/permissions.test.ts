import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { can, requireOwnOrAny, requirePermission } from '../../src/server/core/permissions';
import { memberships } from '../../src/server/db/schema/org';
import { roles } from '../../src/server/db/schema/roles';
import { ALL_PERMISSIONS, ROLE_PRESETS } from '../../src/shared/permissions';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { ctxFor } from '../helpers/ctx';

let t: TestApp;
let admin: Client;
let full: Client;
let other: Client;
beforeAll(async () => {
  t = await testApp();
  admin = await makeOrg(t);
  full = await addMember(t, admin.orgId);
  other = await makeOrg(t, 'Other');
});
afterAll(() => t?.close());

const makeRole = async (name: string, permissions?: string[]) =>
  (await admin.post('/roles', { name, ...(permissions ? { permissions } : {}) })).body;

test('presets: Administrator has everything, Full User all but administration, Requester their own requests', () => {
  expect(ALL_PERMISSIONS).toHaveLength(109);
  expect(ROLE_PRESETS.administrator.permissions).toEqual(ALL_PERMISSIONS);
  expect(ALL_PERMISSIONS.filter((p) => !ROLE_PRESETS.full_user.permissions.includes(p))).toEqual(['purchaseorder.approve', 'portal.manage', 'people.manage', 'role.manage', 'org.manage']);
  expect(ROLE_PRESETS.requester.permissions).toEqual(['request.view', 'request.create', 'request.edit_own', 'request.delete_own']);
});

test('own allows your own record and refuses another person’s; any allows both', async () => {
  const ctx = { ...(await ctxFor(t, full)), permissions: new Set(['asset.edit_own'] as const) };
  expect(() => requireOwnOrAny(ctx, 'asset', 'edit', full.userId)).not.toThrow();
  expect(() => requireOwnOrAny(ctx, 'asset', 'edit', admin.userId)).toThrow(expect.objectContaining({ code: 'forbidden' }));
  expect(() => requireOwnOrAny(ctx, 'asset', 'delete', full.userId)).toThrow(expect.objectContaining({ code: 'forbidden' }));
  expect(can(ctx, 'asset.edit_any')).toBe(false);
  expect(() => requirePermission(ctx, 'asset.view')).toThrow(expect.objectContaining({ code: 'forbidden' }));
  const any = { ...ctx, permissions: new Set(['asset.edit_any'] as const) };
  expect(() => requireOwnOrAny(any, 'asset', 'edit', admin.userId)).not.toThrow();
});

test('the list has the presets with user counts', async () => {
  const { body } = await admin.get('/roles');
  expect(body.items.slice(0, 3).map((r: any) => [r.preset, r.userCount])).toEqual([
    ['administrator', 1],
    ['full_user', 1],
    ['requester', 0],
  ]);
  expect(body.items[0].permissions).toHaveLength(109);
});

test('a new custom role starts from Full User', async () => {
  const role = await makeRole('Starts full');
  expect(role.preset).toBeNull();
  expect(new Set(role.permissions)).toEqual(new Set(ROLE_PRESETS.full_user.permissions));
});

test('names are required, at most 30 characters and unique', async () => {
  expect((await admin.post('/roles', { name: '' })).status).toBe(422);
  expect((await admin.post('/roles', { name: 'x'.repeat(31) })).status).toBe(422);
  await makeRole('Custodian');
  const dup = await admin.post('/roles', { name: ' custodian ' });
  expect(dup.status).toBe(422);
  expect(dup.body.error.fields.name).toBeTruthy();
});

test('an unknown permission is invalid', async () => {
  expect((await admin.post('/roles', { name: 'Odd', permissions: ['everything'] })).status).toBe(422);
});

test('presets cannot be changed or deleted', async () => {
  const preset = (await admin.get('/roles')).body.items[1];
  expect((await admin.patch(`/roles/${preset.id}`, { version: preset.version, name: 'Mine' })).status).toBe(422);
  expect((await admin.del(`/roles/${preset.id}`)).status).toBe(422);
});

test('an edited role takes effect at once, and a stale edit is refused', async () => {
  const role = await makeRole('Viewer', ['asset.view']);
  await t.db.update(memberships).set({ roleId: role.id }).where(eq(memberships.id, full.membershipId));
  expect((await full.get('/me')).body.permissions).toEqual(['asset.view']);
  const ok = await admin.patch(`/roles/${role.id}`, { version: role.version, permissions: ['asset.view', 'location.view'] });
  expect(ok.status).toBe(200);
  expect((await full.get('/me')).body.permissions).toEqual(['asset.view', 'location.view']);
  const stale = await admin.patch(`/roles/${role.id}`, { version: role.version, name: 'Late' });
  expect(stale.status).toBe(409);
  expect(stale.body.error.code).toBe('stale');
});

test('a role in use needs somewhere to move its people', async () => {
  const role = await makeRole('Temporary');
  const p = await addMember(t, admin.orgId);
  await t.db.update(memberships).set({ roleId: role.id }).where(eq(memberships.id, p.membershipId));
  expect((await admin.del(`/roles/${role.id}`)).status).toBe(422);
  expect((await admin.del(`/roles/${role.id}`, { reassignToRoleId: role.id })).status).toBe(422);
  const [foreign] = await t.db.select().from(roles).where(and(eq(roles.organizationId, other.orgId), eq(roles.preset, 'full_user')));
  expect((await admin.del(`/roles/${role.id}`, { reassignToRoleId: foreign!.id })).status).toBe(422);
  const target = (await admin.get('/roles')).body.items[1];
  expect((await admin.del(`/roles/${role.id}`, { reassignToRoleId: target.id })).status).toBe(200);
  expect((await p.get('/me')).body.role.id).toBe(target.id);
});

test('a Full User is refused every role change', async () => {
  const p = await addMember(t, admin.orgId);
  const role = await makeRole('Untouchable');
  expect((await p.post('/roles', { name: 'Nope' })).status).toBe(403);
  expect((await p.patch(`/roles/${role.id}`, { version: 1, name: 'Nope' })).status).toBe(403);
  expect((await p.del(`/roles/${role.id}`)).status).toBe(403);
});

test('nobody can grant permissions they do not have, or take over a role stronger than their own', async () => {
  const manager = await makeRole('Role manager', ['role.manage', 'asset.view']);
  const p = await addMember(t, admin.orgId);
  await t.db.update(memberships).set({ roleId: manager.id }).where(eq(memberships.id, p.membershipId));
  expect((await p.post('/roles', { name: 'Too strong', permissions: ['org.manage'] })).status).toBe(403);
  expect((await p.patch(`/roles/${manager.id}`, { version: 1, permissions: ['role.manage', 'people.manage'] })).status).toBe(403);
  const strong = await makeRole('Strong', ['org.manage']);
  expect((await p.del(`/roles/${strong.id}`)).status).toBe(403);
  expect((await p.post('/roles', { name: 'Fine', permissions: ['asset.view'] })).status).toBe(201);
});

test('another organization’s role is not found', async () => {
  const role = await makeRole('Private');
  expect((await other.patch(`/roles/${role.id}`, { version: 1, name: 'Stolen' })).status).toBe(404);
  expect((await other.del(`/roles/${role.id}`)).status).toBe(404);
  expect((await other.get('/roles')).body.items.map((r: any) => r.name)).not.toContain('Private');
});
