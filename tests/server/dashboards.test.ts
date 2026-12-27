import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t?.close());
beforeEach(async () => {
  t.clock.set('2026-12-15T15:00:00Z');
  a = await makeOrg(t);
  b = await addMember(t, a.orgId);
});

const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const card = (more: object = {}) => ({ title: 'Work', measures: ['created', 'completed'], by: 'time', show: 'line', range: { preset: 'last_7_weeks' }, filter: [], ...more });
const titles = async (c: Client) => ok(await c.get('/dashboards')).items.map((d: any) => d.title);

test('a dashboard keeps its reports, and everyone sees only their own and shared ones', async () => {
  const mine = ok(await a.post('/dashboards', { title: 'Mine', cards: [card()] }), 201);
  const ours = ok(await a.post('/dashboards', { title: 'Ours', shared: true }), 201);
  expect(mine).toMatchObject({ shared: false, version: 1, mayEdit: true, lastViewedAt: null, cards: [{ ...card(), id: expect.any(String) }] });
  expect(await titles(a)).toEqual(['Mine', 'Ours']);
  expect(await titles(b)).toEqual(['Ours']);
  expect((await b.get(`/dashboards/${mine.id}`)).status).toBe(404);
  expect(ok(await b.get(`/dashboards/${ours.id}`))).toMatchObject({ mayEdit: false, mayDelete: false });
  expect((await b.patch(`/dashboards/${ours.id}`, { version: 1, title: 'Theirs' })).status).toBe(403);
  expect((await b.post(`/dashboards/${ours.id}/cards`, card())).status).toBe(403);
  expect((await b.del(`/dashboards/${ours.id}`)).status).toBe(403);
  // When it was last looked at is everyone's own.
  expect(ok(await b.get('/dashboards')).items[0].lastViewedAt).toBe('2026-12-15T15:00:00.000Z');
  expect(ok(await a.get('/dashboards')).items[1].lastViewedAt).toBeNull();
  const other = await makeOrg(t);
  expect(await titles(other)).toEqual([]);
  expect((await other.get(`/dashboards/${ours.id}`)).status).toBe(404);
  expect((await (await addMember(t, a.orgId, 'requester')).get('/dashboards')).status).toBe(403);
});

test('reports are added, moved, changed and removed', async () => {
  const { id } = ok(await b.post('/dashboards', { title: 'Mine' }), 201);
  ok(await b.post(`/dashboards/${id}/cards`, card({ title: 'One' })), 201);
  const { cards: [one, two], version } = ok(await b.post(`/dashboards/${id}/cards`, card({ title: 'Two', by: 'team', show: 'bar' })), 201);
  const moved = ok(await b.patch(`/dashboards/${id}`, { version, cards: [two, { ...one, title: 'First' }] }));
  expect(moved).toMatchObject({ title: 'Mine', version: version + 1, cards: [{ id: two.id, title: 'Two' }, { id: one.id, title: 'First' }] });
  expect((await b.patch(`/dashboards/${id}`, { version, cards: [] })).status).toBe(409);
  expect(ok(await b.patch(`/dashboards/${id}`, { version: moved.version, title: 'Ours', shared: true }))).toMatchObject({ title: 'Ours', shared: true, cards: [{}, {}] });
  // Someone who runs the organization can remove what others shared, but not change it.
  expect(ok(await a.get(`/dashboards/${id}`))).toMatchObject({ mayEdit: false, mayDelete: true });
  ok(await a.del(`/dashboards/${id}`));
  expect((await b.get(`/dashboards/${id}`)).status).toBe(404);
});

test('what does not make a report is refused', async () => {
  const refused = async (more: object, field: string) => {
    const r = await a.post('/dashboards', { title: 'Mine', cards: [card(more)] });
    expect(r.status, JSON.stringify(more)).toBe(422);
    expect(Object.keys(r.body.error.fields)).toContain(`cards.0.${field}`);
  };
  await refused({ title: ' ' }, 'title');
  await refused({ measures: [] }, 'measures');
  await refused({ measures: ['created', 'total_cost'] }, 'measures');
  await refused({ measures: ['req_pending'], by: 'team', show: 'bar' }, 'by');
  await refused({ by: 'team' }, 'show');
  await refused({ range: { preset: 'someday' } }, 'range');
});
