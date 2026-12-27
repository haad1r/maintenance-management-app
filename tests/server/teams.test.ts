import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';

let t: TestApp;
let admin: Client;
let p: Client;
let other: Client;
beforeAll(async () => {
  t = await testApp();
  admin = await makeOrg(t);
  p = await addMember(t, admin.orgId, 'full_user', { name: 'Pat Member' });
  other = await makeOrg(t, 'Other');
});
afterAll(() => t?.close());

const make = async (name: string, members: { userId: string; isAdmin?: boolean }[] = []) =>
  (await admin.post('/teams', { name, colour: 'blue', members })).body;

test('a team is created with members and administrators, and appears on the person', async () => {
  const team = await make('Grounds', [{ userId: p.userId, isAdmin: true }, { userId: admin.userId }]);
  expect(team).toMatchObject({ name: 'Grounds', colour: 'blue', memberCount: 2 });
  expect(team.members.find((m: any) => m.id === p.userId)).toMatchObject({ name: 'Pat Member', isAdmin: true });
  expect((await admin.get(`/people/${p.userId}`)).body.teams).toEqual([{ id: team.id, name: 'Grounds', colour: 'blue' }]);
});

test('editing replaces members, and a stale edit is refused', async () => {
  const team = await make('Electrical', [{ userId: p.userId }]);
  const res = await admin.patch(`/teams/${team.id}`, { version: team.version, name: 'Power', members: [{ userId: admin.userId }] });
  expect(res.body).toMatchObject({ name: 'Power', memberCount: 1 });
  expect(res.body.members[0].id).toBe(admin.userId);
  expect((await admin.patch(`/teams/${team.id}`, { version: team.version, name: 'Late' })).status).toBe(409);
});

test('names are required and unique, and members must be active people here', async () => {
  await make('Unique');
  expect((await admin.post('/teams', { name: 'unique' })).status).toBe(422);
  expect((await admin.post('/teams', { name: ' ' })).status).toBe(422);
  expect((await admin.post('/teams', { name: 'Foreign', members: [{ userId: other.userId }] })).status).toBe(422);
  const gone = await addMember(t, admin.orgId);
  await admin.post(`/people/${gone.userId}/deactivate`);
  expect((await admin.post('/teams', { name: 'Ghosts', members: [{ userId: gone.userId }] })).status).toBe(422);
});

test('a deactivated member is not counted but returns with the team when reactivated', async () => {
  const q = await addMember(t, admin.orgId);
  const team = await make('Returners', [{ userId: q.userId }, { userId: p.userId }]);
  await admin.post(`/people/${q.userId}/deactivate`);
  const now = (await admin.get(`/teams/${team.id}`)).body;
  expect(now.memberCount).toBe(1);
  await admin.patch(`/teams/${team.id}`, { version: now.version, members: [{ userId: p.userId }] });
  await admin.post(`/people/${q.userId}/reactivate`);
  expect((await admin.get(`/teams/${team.id}`)).body.memberCount).toBe(2);
});

test('a team administrator may edit their team without the general permission', async () => {
  const role = (await admin.post('/roles', { name: 'Looks only', permissions: ['team.view'] })).body;
  const q = await addMember(t, admin.orgId);
  await admin.patch(`/people/${q.userId}`, { version: 1, roleId: role.id });
  const mine = await make('Mine', [{ userId: q.userId, isAdmin: true }]);
  const plain = await make('Plain', [{ userId: q.userId }]);
  expect((await q.patch(`/teams/${mine.id}`, { version: 1, description: 'ours' })).status).toBe(200);
  expect((await q.patch(`/teams/${plain.id}`, { version: 1, description: 'ours' })).status).toBe(403);
  expect((await q.del(`/teams/${mine.id}`)).status).toBe(403);
});

test('a deleted team disappears', async () => {
  const team = await make('Brief', [{ userId: p.userId }]);
  expect((await admin.del(`/teams/${team.id}`)).status).toBe(200);
  expect((await admin.get(`/teams/${team.id}`)).status).toBe(404);
  expect((await admin.get('/teams?q=brief')).body.total).toBe(0);
  expect((await admin.get(`/people/${p.userId}`)).body.teams.map((x: any) => x.name)).not.toContain('Brief');
});

test('another organization is refused', async () => {
  const team = await make('Secret');
  expect((await other.get('/teams')).body.total).toBe(0);
  expect((await other.get(`/teams/${team.id}`)).status).toBe(404);
  expect((await other.patch(`/teams/${team.id}`, { version: 1, name: 'Taken' })).status).toBe(404);
  expect((await other.del(`/teams/${team.id}`)).status).toBe(404);
});

test('only Administrators, the team administrators and its creator choose who is in a team', async () => {
  const lead = await addMember(t, admin.orgId);
  const team = await make('Closed', [{ userId: lead.userId, isAdmin: true }]);
  const joining = [...team.members.map((m: any) => ({ userId: m.id, isAdmin: m.isAdmin })), { userId: p.userId, isAdmin: false }];

  const refused = await p.patch(`/teams/${team.id}`, { version: 1, members: joining });
  expect(refused.status).toBe(403);
  expect((await admin.get(`/teams/${team.id}`)).body.memberCount).toBe(1);

  const demoting = [{ userId: lead.userId, isAdmin: false }];
  expect((await p.patch(`/teams/${team.id}`, { version: 1, members: demoting })).status).toBe(403);

  const renamed = await p.patch(`/teams/${team.id}`, { version: 1, name: 'Closed crew', members: joining.slice(0, 1) });
  expect(renamed.body).toMatchObject({ name: 'Closed crew', memberCount: 1 });
  expect((await lead.patch(`/teams/${team.id}`, { version: 2, members: joining })).body.memberCount).toBe(2);

  const own = (await p.post('/teams', { name: 'Own', members: [] })).body;
  expect((await p.patch(`/teams/${own.id}`, { version: 1, members: [{ userId: p.userId }] })).body.memberCount).toBe(1);
});
