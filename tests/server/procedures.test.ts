import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { procedureVersions } from '../../src/server/db/schema/procedures';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let staff: Client;
let other: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  staff = await addMember(t, a.orgId, 'full_user', { name: 'Sam Staff' });
  other = await makeOrg(t, 'Other');
});
afterAll(() => t?.close());

const box = (id: string, more = {}) => ({ id, type: 'checkbox', label: `Check ${id}`, ...more });
const make = async (body: Record<string, unknown> = {}, c = a) => {
  const res = await c.post('/procedures', { name: 'Roof check', items: [box('a')], publish: true, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const versions = (id: string) => t.db.select().from(procedureVersions).where(eq(procedureVersions.procedureId, id)).orderBy(procedureVersions.number);

test('a procedure is published with its links, and filtered by them', async () => {
  const category = (await a.post('/categories', { name: 'Inspection', icon: 'clipboard-check', colour: 'purple' })).body;
  const team = (await a.post('/teams', { name: 'Roofers' })).body;
  const location = (await a.post('/locations', { name: 'Roof' })).body;
  const asset = (await a.post('/assets', { name: 'Gutter' })).body;
  const p = await make({ name: 'Visual roof check', description: 'After storms', scoring: true, goal: 80, categoryIds: [category.id], teamIds: [team.id], locationIds: [location.id], assetIds: [asset.id], items: [{ id: 'h', type: 'heading', label: 'Outside' }, box('a'), box('b')] });
  expect(p).toMatchObject({
    name: 'Visual roof check', description: 'After storms', scoring: true, goal: 80, publishedVersion: 1, fieldCount: 2, version: 1,
    categories: [{ name: 'Inspection', colour: 'purple' }], inCharge: [{ name: 'Roofers' }], locations: [{ name: 'Roof' }], assets: [{ name: 'Gutter' }], createdBy: { id: a.userId },
  });
  for (const [field, id] of [['category', category.id], ['team', team.id], ['location', location.id], ['asset', asset.id], ['creator', a.userId]]) {
    const filter = encodeURIComponent(JSON.stringify([{ field, op: 'in', values: [id] }]));
    expect([field, (await staff.get(`/procedures?filter=${filter}`)).body.total]).toEqual([field, 1]);
  }
  expect((await staff.get('/procedures?q=visual')).body.items[0].id).toBe(p.id);
});

test('a draft may be unfinished, is seen only by its author, and is checked when published', async () => {
  const draft = await make({ name: 'Secret draft', publish: false, items: [{ id: 'x', type: 'choice', label: '' }] });
  expect(draft.publishedVersion).toBeNull();
  expect((await a.get('/procedures?tab=drafts&q=secret')).body.total).toBe(1);
  expect((await a.get('/procedures?q=secret')).body.total).toBe(0);
  expect((await staff.get('/procedures?tab=drafts&q=secret')).body.total).toBe(0);
  for (const res of [await staff.get(`/procedures/${draft.id}`), await staff.patch(`/procedures/${draft.id}`, { version: 1, name: 'x' }), await staff.del(`/procedures/${draft.id}`)]) expect(res.status).toBe(404);
  const refused = await a.patch(`/procedures/${draft.id}`, { version: 1, publish: true });
  expect(refused.status).toBe(422);
  expect(Object.keys(refused.body.error.fields)).toEqual(['items.0.label', 'items.0.options']);
  const done = await a.patch(`/procedures/${draft.id}`, { version: 1, publish: true, items: [box('x')] });
  expect(done.body).toMatchObject({ publishedVersion: 1, fieldCount: 1 });
  expect((await staff.get(`/procedures/${draft.id}`)).status).toBe(200);
  expect((await a.post('/procedures', { name: 'Empty', publish: true })).body.error.fields).toHaveProperty('items');
});

test('each change of the fields makes a version, and a new name does not', async () => {
  const p = await make({ name: 'Versions' });
  const named = (await staff.patch(`/procedures/${p.id}`, { version: 1, name: 'Versions 2' })).body;
  expect(named).toMatchObject({ name: 'Versions 2', publishedVersion: 1 });
  const changed = (await staff.patch(`/procedures/${p.id}`, { version: 2, items: [box('a'), box('b')] })).body;
  expect(changed).toMatchObject({ publishedVersion: 2, fieldCount: 2 });
  expect((await a.patch(`/procedures/${p.id}`, { version: 3, items: [box('a'), box('b')] })).body.publishedVersion).toBe(2);
  expect((await a.patch(`/procedures/${p.id}`, { version: 3, items: [] })).status).toBe(422);
  expect((await a.patch(`/procedures/${p.id}`, { version: 1, name: 'late' })).status).toBe(409);
  const list = (await a.get(`/procedures/${p.id}/versions`)).body.items;
  expect(list.map((v: any) => [v.number, v.publishedBy.name, v.items.length])).toEqual([[2, 'Sam Staff', 2], [1, expect.any(String), 1]]);
});

test('a nested procedure is written out, and follows its own changes', async () => {
  const inner = await make({ name: 'Ladder safety', items: [box('a'), box('b', { showIf: { field: 'a', is: ['true'] } })] });
  const outer = await make({ name: 'Gutters', items: [box('a'), { id: 'n', type: 'procedure', procedureId: inner.id }, box('z')] });
  expect(outer.fieldCount).toBe(4);
  const [first] = await versions(outer.id);
  expect(first!.items.map((i) => i.id)).toEqual(['a', 'n', 'n.a', 'n.b', 'z']);
  expect(first!.items[1]).toMatchObject({ label: 'Ladder safety' });
  expect(first!.items[3]).toMatchObject({ showIf: { field: 'n.a' }, within: ['n'] });
  await a.patch(`/procedures/${inner.id}`, { version: 1, items: [box('only')] });
  expect((await versions(outer.id)).at(-1)).toMatchObject({ number: 2, items: [{ id: 'a' }, { id: 'n' }, { id: 'n.only' }, { id: 'z' }] });
  expect((await a.get(`/procedures/${outer.id}`)).body).toMatchObject({ publishedVersion: 2, fieldCount: 3 });
  // In a circle, deleted or unpublished.
  expect((await a.patch(`/procedures/${inner.id}`, { version: 2, items: [{ id: 'n', type: 'procedure', procedureId: outer.id }] })).body.error.fields).toHaveProperty('items.0.procedureId');
  const self = await a.patch(`/procedures/${outer.id}`, { version: (await a.get(`/procedures/${outer.id}`)).body.version, items: [{ id: 'n', type: 'procedure', procedureId: outer.id }] });
  expect(self.status).toBe(422);
  const draft = await make({ publish: false });
  expect((await a.post('/procedures', { name: 'x', publish: true, items: [{ id: 'n', type: 'procedure', procedureId: draft.id }] })).body.error.fields).toHaveProperty('items.0.procedureId');
  const refused = await a.del(`/procedures/${inner.id}`);
  expect([refused.status, refused.body.error.message]).toEqual([422, 'This is used in “Gutters”. Take it out there first.']);
});

test('files, people and teams inside the fields are checked and named', async () => {
  const file = (await upload(t, a, 'p.png', await png())).body;
  const team = (await a.post('/teams', { name: 'Night' })).body;
  const p = await make({ items: [box('a', { fileIds: [file.id], assignees: { people: [staff.userId], teams: [team.id] } })] });
  expect(p).toMatchObject({ files: [{ id: file.id }], people: [{ name: 'Sam Staff' }], teams: [{ name: 'Night' }] });
  expect((await staff.get(`/files/${file.id}`)).status).toBe(200);
  // A file taken out again stays with the version that had it.
  await a.patch(`/procedures/${p.id}`, { version: 1, items: [box('a')] });
  expect((await staff.get(`/files/${file.id}`)).status).toBe(200);
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.get(`/files/${file.id}`)).status).toBe(404);
  for (const bad of [{ fileIds: [crypto.randomUUID()] }, { assignees: { people: [other.userId], teams: [] } }, { assignees: { people: [], teams: [crypto.randomUUID()] } }]) {
    const res = await a.post('/procedures', { name: 'x', items: [box('a'), box('b', bad)] });
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.error.fields)[0]).toMatch(/^items\.1\./);
  }
});

test('other organizations and requesters have no procedures here', async () => {
  const p = await make();
  expect((await other.get('/procedures')).body.total).toBe(0);
  for (const res of [await other.get(`/procedures/${p.id}`), await other.get(`/procedures/${p.id}/versions`), await other.patch(`/procedures/${p.id}`, { version: 1, name: 'x' }), await other.del(`/procedures/${p.id}`)]) expect(res.status).toBe(404);
  expect((await other.post('/procedures', { name: 'x', publish: true, items: [{ id: 'n', type: 'procedure', procedureId: p.id }] })).status).toBe(422);
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.get('/procedures')).status).toBe(403);
  expect((await a.del(`/procedures/${p.id}`)).status).toBe(200);
  expect((await a.get(`/procedures/${p.id}`)).status).toBe(404);
});
