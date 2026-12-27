import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { activity } from '../../src/server/db/schema/activity';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let staff: Client;
let asker: Client;
let nosy: Client;
let other: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  staff = await addMember(t, a.orgId, 'full_user', { name: 'Sam Staff' });
  asker = await addMember(t, a.orgId, 'requester', { name: 'Ana Asker' });
  nosy = await addMember(t, a.orgId, 'requester');
  other = await makeOrg(t, 'Other');
});
beforeEach(() => t.clock.set('2026-12-15T15:00:00Z'));
afterAll(() => t?.close());

const ask = async (body: Record<string, unknown> = {}, c = asker) => {
  const res = await c.post('/requests', { title: 'Door sticks', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const approve = (id: string, c = staff) => c.post('/workorders', { title: 'Fix door', requestId: id });
const decline = (id: string, reason: unknown = 'Already planned', c = staff) => c.post(`/requests/${id}/decline`, { reason });

test('a requester asks for work, and staff see it', async () => {
  const location = (await a.post('/locations', { name: 'Lobby' })).body;
  const asset = (await a.post('/assets', { name: 'Front door' })).body;
  const picture = (await upload(t, asker, 'p.png', await png())).body;
  const made = await ask({ description: 'Hard to open', priority: 'high', locationId: location.id, assetId: asset.id, pictures: [picture.id] });
  expect(made).toMatchObject({
    number: 1, title: 'Door sticks', description: 'Hard to open', priority: 'high', status: 'pending', location: { name: 'Lobby' }, asset: { name: 'Front door' },
    pictures: [{ id: picture.id }], files: [], contact: '', createdBy: { name: 'Ana Asker' }, workOrder: null, declineReason: null, decidedBy: null, decidedAt: null,
  });
  expect((await staff.get(`/requests/${made.id}`)).body.title).toBe('Door sticks');
  expect((await ask()).number).toBe(2);
});

test('attaching a file you cannot see does not open it', async () => {
  const limited = await addMember(t, a.orgId, 'full_user', { visibility: 'limited' });
  const [onWork, onRequest, own] = [(await upload(t, a, 'w.png', await png())).body.id, (await upload(t, asker, 'r.png', await png())).body.id, (await upload(t, nosy, 'n.png', await png())).body.id];
  const wo = (await a.post('/workorders', { title: 'Hidden', pictures: [onWork] })).body;
  await ask({ pictures: [onRequest] });
  for (const id of [onWork, onRequest]) {
    expect((await nosy.post('/requests', { title: 'x', pictures: [id] })).status).toBe(422);
    expect((await nosy.get(`/files/${id}`)).status).toBe(404);
  }
  expect((await limited.post('/workorders', { title: 'x', files: [onWork] })).status).toBe(422);
  const mine = await ask({ pictures: [own] }, nosy);
  expect((await nosy.patch(`/requests/${mine.id}`, { version: 1, pictures: [own, onWork] })).status).toBe(422);
  expect((await nosy.patch(`/requests/${mine.id}`, { version: 1, pictures: [], files: [own] })).status).toBe(200);
  // Staff who can see a file may put it on other records.
  expect((await staff.post('/workorders', { title: 'Same picture', pictures: [onWork, onRequest] })).status).toBe(201);
  expect(wo.pictures).toHaveLength(1);
});

test('a requester sees only their own requests and the files on them', async () => {
  const picture = (await upload(t, asker, 'p.png', await png())).body;
  const mine = await ask({ title: 'Private thing', pictures: [picture.id] });
  for (const res of [await nosy.get(`/requests/${mine.id}`), await nosy.patch(`/requests/${mine.id}`, { version: 1, title: 'x' }), await nosy.del(`/requests/${mine.id}`), await nosy.get(`/files/${picture.id}`), await nosy.get(`/files/${picture.id}/thumbnail`)]) {
    expect(res.status).toBe(404);
  }
  expect((await nosy.get('/requests?q=private')).body.total).toBe(0);
  expect((await asker.get('/requests?q=private')).body.total).toBe(1);
  for (const c of [asker, staff]) expect((await c.get(`/files/${picture.id}`)).status).toBe(200);
});

test('a requester cannot reach work orders or other records', async () => {
  const wo = (await a.post('/workorders', { title: 'Secret job' })).body;
  for (const path of ['/workorders', `/workorders/${wo.id}`, '/workorders/todo', `/workorders/${wo.id}/feed`, '/locations', '/assets', '/vendors', '/people']) {
    expect((await asker.get(path)).status, path).toBe(403);
  }
  const picture = (await upload(t, a, 'p.png', await png())).body;
  await a.patch(`/workorders/${wo.id}`, { version: 1, pictures: [picture.id] });
  expect((await asker.get(`/files/${picture.id}`)).status).toBe(404);
  expect((await asker.post('/workorders', { title: 'x' })).status).toBe(403);
});

test('their own can be changed and deleted until it is decided', async () => {
  const x = await ask();
  expect((await asker.patch(`/requests/${x.id}`, { version: 1, title: 'Door stuck' })).body).toMatchObject({ title: 'Door stuck', version: 2 });
  expect((await asker.patch(`/requests/${x.id}`, { version: 1, title: 'Late' })).status).toBe(409);
  await decline(x.id);
  const late = await asker.patch(`/requests/${x.id}`, { version: 3, title: 'Again' });
  expect([late.status, late.body.error.message]).toEqual([422, 'This request was already declined.']);
  expect((await asker.del(`/requests/${x.id}`)).status).toBe(422);
  expect((await a.del(`/requests/${x.id}`)).status).toBe(200);
  const y = await ask();
  expect((await asker.del(`/requests/${y.id}`)).status).toBe(200);
  expect((await asker.get(`/requests/${y.id}`)).status).toBe(404);
});

test('approving creates the work order and links both', async () => {
  const x = await ask();
  expect((await approve(x.id, asker)).status).toBe(403);
  const wo = (await approve(x.id)).body;
  expect(wo).toMatchObject({ title: 'Fix door', request: { id: x.id, number: x.number, by: 'Ana Asker' }, createdBy: { name: 'Sam Staff' } });
  const seen = (await asker.get(`/requests/${x.id}`)).body;
  expect(seen).toMatchObject({ status: 'approved', workOrder: { id: wo.id, number: wo.number, status: 'open' }, decidedBy: { name: 'Sam Staff' }, decidedAt: '2026-12-15T15:00:00.000Z' });
  expect((await asker.get(`/workorders/${wo.id}`)).status).toBe(403);
  await staff.post(`/workorders/${wo.id}/status`, { status: 'in_progress' });
  expect((await asker.get(`/requests/${x.id}`)).body.workOrder.status).toBe('in_progress');
  const verbs = await t.db.select().from(activity).where(and(eq(activity.subjectId, x.id), eq(activity.subjectType, 'request')));
  expect(verbs.map((v) => v.verb)).toEqual(['created', 'approved']);
});

test('a request is decided once', async () => {
  const x = await ask();
  const both = await Promise.all([approve(x.id), approve(x.id, a), decline(x.id, 'No', a)]);
  expect(both.filter((r) => r.status < 300)).toHaveLength(1);
  const refused = both.find((r) => r.status >= 300)!;
  expect(refused.body.error.message).toMatch(/^This request was already (approved|declined)\.$/);
  const linked = encodeURIComponent(JSON.stringify([{ field: 'fromRequest', op: 'in', values: ['yes'] }]));
  const made = (await a.get(`/workorders?limit=100&filter=${linked}`)).body.items.filter((w: any) => w.request.id === x.id);
  expect(made.length).toBeLessThanOrEqual(1);
  expect((await approve(x.id)).status).toBe(422);
  expect((await decline(x.id)).status).toBe(422);
});

test('a refused work order leaves the request waiting', async () => {
  const x = await ask();
  expect((await staff.post('/workorders', { title: 'x', requestId: x.id, dueTime: '10:00' })).status).toBe(422);
  expect((await staff.get(`/requests/${x.id}`)).body.status).toBe('pending');
});

test('declining needs a reason, which the requester sees', async () => {
  const x = await ask();
  expect((await decline(x.id, '  ')).status).toBe(422);
  expect((await decline(x.id, 'No', asker)).status).toBe(403);
  expect((await decline(x.id, 'The door is being replaced')).status).toBe(200);
  expect((await asker.get(`/requests/${x.id}`)).body).toMatchObject({ status: 'declined', declineReason: 'The door is being replaced', decidedBy: { name: 'Sam Staff' }, workOrder: null });
});

test('requesters choose from names alone', async () => {
  const building = (await a.post('/locations', { name: 'North building', address: '1 Hidden Street' })).body;
  const room = (await a.post('/locations', { name: 'Choice room', parentId: building.id })).body;
  await a.post('/assets', { name: 'Choice fan', serialNumber: 'SECRET' });
  expect((await asker.get('/requests/choices/location?q=choice')).body).toEqual({ items: [{ id: room.id, name: 'Choice room', within: 'North building' }], total: 1 });
  expect((await asker.get('/requests/choices/asset?q=choice')).body.items).toEqual([{ id: expect.any(String), name: 'Choice fan', within: '' }]);
  expect((await asker.get('/requests/choices/vendor')).status).toBe(422);
  const none = (await a.post('/roles', { name: 'Nothing', permissions: ['team.view'] })).body;
  const reader = await addMember(t, a.orgId);
  await a.patch(`/people/${reader.userId}`, { version: 1, roleId: none.id });
  expect((await reader.get('/requests/choices/location')).status).toBe(403);
});

test('requests can be searched, filtered and sorted', async () => {
  const org = await makeOrg(t, 'Lists');
  await ask({ title: 'Low one', priority: 'low' }, org);
  const second = await ask({ title: 'High one', priority: 'high' }, org);
  await decline(second.id, 'No', org);
  const get = async (filter: object[], sort = 'createdAt:asc') => (await org.get(`/requests?sort=${sort}&filter=${encodeURIComponent(JSON.stringify(filter))}`)).body.items?.map((r: any) => r.title);
  expect(await get([{ field: 'status', op: 'in', values: ['pending'] }])).toEqual(['Low one']);
  expect(await get([{ field: 'priority', op: 'in', values: ['high'] }])).toEqual(['High one']);
  expect(await get([], 'priority:desc')).toEqual(['High one', 'Low one']);
});

test('another organization is refused', async () => {
  const x = await ask();
  expect((await other.get(`/requests/${x.id}`)).status).toBe(404);
  expect((await other.patch(`/requests/${x.id}`, { version: 1, title: 'x' })).status).toBe(404);
  expect((await decline(x.id, 'No', other)).status).toBe(404);
  expect((await approve(x.id, other)).status).toBe(404);
  expect((await other.del(`/requests/${x.id}`)).status).toBe(404);
  const location = (await other.post('/locations', { name: 'Theirs' })).body;
  expect((await asker.post('/requests', { title: 'x', locationId: location.id })).status).toBe(422);
});

test('only people concerned are told about a request', async () => {
  const heard: Record<string, string[]> = { asker: [], nosy: [], staff: [] };
  for (const [name, c] of Object.entries({ asker, nosy, staff })) {
    t.app.events.add({ orgId: a.orgId, userId: c.userId, send: (e) => e.subjectType !== 'notification' && void heard[name]!.push(`${e.subjectType}:${e.type}`), close: () => {} });
  }
  const x = await ask();
  const wo = (await approve(x.id)).body;
  await staff.post(`/workorders/${wo.id}/status`, { status: 'done' });
  expect(heard.asker).toEqual(['request:created', 'request:approved', 'request:work_changed']);
  expect(heard.nosy).toEqual([]);
  expect(heard.staff).toContain('request:approved');
});
