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
  const res = await c.post('/locations', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};

test('a location keeps every field and its pictures in order', async () => {
  const pics = [(await upload(t, a, 'one.png', await png())).body.id, (await upload(t, a, 'two.png', await png())).body.id];
  const doc = (await upload(t, a, 'plan.txt', Buffer.from('plan'))).body.id;
  const team = (await a.post('/teams', { name: 'Grounds' })).body;
  const vendor = (await a.post('/vendors', { name: 'Acme Lifts' })).body;
  const loc = await make({
    name: 'Main Hall', address: '1 Sample St', description: 'Big room', teamIds: [team.id], vendorIds: [vendor.id],
    code: 'HALL-1', pictures: [pics[1], pics[0]], files: [doc],
  });
  expect(loc).toMatchObject({ name: 'Main Hall', address: '1 Sample St', code: 'HALL-1', parent: null, childCount: 0 });
  expect(loc.pictures.map((f: any) => f.id)).toEqual([pics[1], pics[0]]);
  expect(loc.files[0].name).toBe('plan.txt');
  expect(loc.teams[0].name).toBe('Grounds');
  expect(loc.vendors[0].name).toBe('Acme Lifts');
  const linked = (await a.get(`/vendors/${vendor.id}`)).body;
  expect(linked.locations[0]).toMatchObject({ id: loc.id, name: 'Main Hall' });
});

test('sub-locations show their parent, path and count', async () => {
  const top = await make({ name: 'Building' });
  const mid = await make({ name: 'Floor 1', parentId: top.id });
  const leaf = await make({ name: 'Kitchen', parentId: mid.id });
  expect(leaf.path.map((p: any) => p.name)).toEqual(['Building', 'Floor 1']);
  expect((await a.get(`/locations/${top.id}`)).body.childCount).toBe(1);
  const filter = encodeURIComponent(JSON.stringify([{ field: 'parent', op: 'in', values: [top.id] }]));
  expect((await a.get(`/locations?filter=${filter}`)).body.items.map((l: any) => l.name)).toEqual(['Floor 1']);
});

test('a location cannot be moved under itself or its own descendant', async () => {
  const top = await make({ name: 'Loop top' });
  const mid = await make({ name: 'Loop mid', parentId: top.id });
  const leaf = await make({ name: 'Loop leaf', parentId: mid.id });
  for (const parentId of [top.id, mid.id, leaf.id]) {
    expect((await a.patch(`/locations/${top.id}`, { version: top.version, parentId })).status).toBe(422);
  }
});

test('deleting one with children asks what to do, then does exactly that', async () => {
  const top = await make({ name: 'D top' });
  const mid = await make({ name: 'D mid', parentId: top.id });
  const leaf = await make({ name: 'D leaf', parentId: mid.id });
  expect((await a.del(`/locations/${mid.id}`)).status).toBe(422);
  expect((await a.del(`/locations/${mid.id}`, { children: 'reparent' })).status).toBe(200);
  expect((await a.get(`/locations/${leaf.id}`)).body.parent.id).toBe(top.id);
  const deep = await make({ name: 'D deep', parentId: leaf.id });
  expect((await a.del(`/locations/${top.id}`, { children: 'delete' })).status).toBe(200);
  for (const gone of [top, leaf, deep]) expect((await a.get(`/locations/${gone.id}`)).status).toBe(404);
});

test('codes are unique, can be generated and print as a QR label', async () => {
  await make({ name: 'Coded', code: 'ABC' });
  expect((await a.post('/locations', { name: 'Copy', code: ' ABC ' })).status).toBe(422);
  await make({ name: 'Elsewhere', code: 'ABC' }, b);
  const one = (await a.post('/codes')).body.code;
  expect(one).toMatch(/^[A-Z0-9]{8,}$/);
  expect((await a.post('/codes')).body.code).not.toBe(one);
  const label = await a.get('/codes/ABC/label');
  expect(label.headers['content-type']).toContain('image/svg+xml');
  expect(label.body).toContain('<svg');
  expect(label.body).toContain('Scan to report or view');
  expect(label.body).toContain('>ABC<');
  expect(label.body).toContain('data:image/png;base64,');
  expect((await a.get('/codes/UNKNOWN/label')).status).toBe(404);
});

test('a deleted record frees its code', async () => {
  const first = await make({ name: 'First', code: 'REUSE' });
  await a.del(`/locations/${first.id}`);
  await make({ name: 'Second', code: 'REUSE' });
});

test('edits are versioned and recorded', async () => {
  const loc = await make({ name: 'Before' });
  const ok = await a.patch(`/locations/${loc.id}`, { version: loc.version, name: 'After' });
  expect(ok.body).toMatchObject({ name: 'After', version: loc.version + 1 });
  expect((await a.patch(`/locations/${loc.id}`, { version: loc.version, name: 'Late' })).status).toBe(409);
  expect((await a.get(`/locations/${loc.id}`)).body.name).toBe('After');
});

test('links to another organization’s records, or to unknown ones, are refused', async () => {
  const foreign = {
    parentId: (await make({ name: 'B loc' }, b)).id,
    vendorIds: [(await b.post('/vendors', { name: 'B vendor' })).body.id],
    teamIds: [(await b.post('/teams', { name: 'B team' })).body.id],
    pictures: [(await upload(t, b, 'b.png', await png())).body.id],
  };
  for (const [field, value] of Object.entries(foreign)) {
    const res = await a.post('/locations', { name: 'Bad', [field]: value });
    expect(res.status, field).toBe(422);
    expect(res.body.error.fields[field], field).toBeTruthy();
  }
  const doc = (await upload(t, a, 'x.txt', Buffer.from('x'))).body.id;
  expect((await a.post('/locations', { name: 'Bad', pictures: [doc] })).status).toBe(422);
});

test('another organization and people without permission are refused', async () => {
  const loc = await make({ name: 'Ours' });
  expect((await b.get(`/locations/${loc.id}`)).status).toBe(404);
  expect((await b.patch(`/locations/${loc.id}`, { version: 1, name: 'x' })).status).toBe(404);
  expect((await b.del(`/locations/${loc.id}`)).status).toBe(404);
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.get('/locations')).status).toBe(403);
  expect((await requester.post('/locations', { name: 'x' })).status).toBe(403);
});

test('someone who may delete only their own cannot delete another person’s sub-locations with it', async () => {
  const role = (await a.post('/roles', { name: 'Own only', permissions: ['location.view', 'location.create', 'location.delete_own'] })).body;
  const p = await addMember(t, a.orgId);
  await a.patch(`/people/${p.userId}`, { version: 1, roleId: role.id });
  const mine = await make({ name: 'Mine' }, p);
  const theirs = await make({ name: 'Theirs', parentId: mine.id });
  expect((await p.del(`/locations/${mine.id}`, { children: 'delete' })).status).toBe(403);
  expect((await a.get(`/locations/${theirs.id}`)).status).toBe(200);
  expect((await p.del(`/locations/${mine.id}`, { children: 'reparent' })).status).toBe(200);
});
