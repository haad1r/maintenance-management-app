import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let meter: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t);
});
beforeEach(async () => {
  t.clock.set('2026-12-15T15:00:00Z');
  meter = ok(await a.post('/meters', { name: 'Run hours', unit: 'hours' }), 201).id;
});
afterAll(() => t?.close());

const field = (more = {}) => ({ id: 'm', type: 'meter', label: 'Read the hours', meterId: meter, required: true, ...more });
const publish = (items: object[]) => a.post('/procedures', { name: 'Monthly check', items, publish: true });
const started = async () => {
  const p = ok(await publish([field()]), 201);
  return ok(await a.post('/workorders', { title: 'Check', procedureId: p.id }), 201);
};
const answer = (id: string, value: unknown) => a.put(`/workorders/${id}/procedure/answers/m`, { value });
const readings = async () => ok(await a.get(`/meters/${meter}/readings`)).items;

test('a meter field needs a meter that exists, and says which one it is', async () => {
  expect((await publish([field({ meterId: null })])).body.error.fields).toEqual({ 'items.0.meterId': 'Choose a meter.' });
  const other = await makeOrg(t, 'Other');
  const theirs = ok(await other.post('/meters', { name: 'X', unit: 'C' }), 201).id;
  expect((await publish([field({ meterId: theirs })])).body.error.fields).toHaveProperty(['items.0.meterId']);
  expect(ok(await publish([field()]), 201).meters).toEqual([{ id: meter, name: 'Run hours', deleted: false, unit: 'hours' }]);
});

test('answering records one reading, correcting changes it and clearing takes it back', async () => {
  const wo = await started();
  ok(await answer(wo.id, 1200.5));
  expect(await readings()).toMatchObject([{ value: 1200.5, at: '2026-12-15T15:00:00.000Z', answer: true, workOrder: { id: wo.id, number: wo.number } }]);
  t.clock.advance(3600_000);
  ok(await answer(wo.id, 1201));
  expect(await readings()).toMatchObject([{ value: 1201, at: '2026-12-15T15:00:00.000Z' }]);
  expect(ok(await a.get(`/meters/${meter}`)).last.value).toBe(1201);
  ok(await answer(wo.id, null));
  expect(await readings()).toEqual([]);
  expect((await answer(wo.id, 1.2345)).status).toBe(422);
  expect((await answer(wo.id, 'many')).status).toBe(422);
  ok(await answer(wo.id, 1300));
  ok(await a.post(`/workorders/${wo.id}/status`, { status: 'done' }));
  ok(await a.post(`/workorders/${wo.id}/status`, { status: 'open' }));
  expect(await readings()).toMatchObject([{ value: 1300 }]);
});

test('it can only be changed where it was recorded, while that is still there', async () => {
  const wo = await started();
  ok(await answer(wo.id, 10));
  const [r] = await readings();
  const res = await a.patch(`/meters/${meter}/readings/${r.id}`, { value: 11 });
  expect(res.status).toBe(422);
  expect(res.body.error.message).toMatch(/on a work order/);
  ok(await a.del(`/workorders/${wo.id}`));
  expect(await readings()).toMatchObject([{ value: 10, workOrder: null }]);
  ok(await a.patch(`/meters/${meter}/readings/${r.id}`, { value: 11 }));
});

test('a deleted meter leaves the answer without a reading', async () => {
  const wo = await started();
  ok(await a.del(`/meters/${meter}`));
  ok(await answer(wo.id, 10));
  expect(ok(await a.get(`/workorders/${wo.id}/procedure`)).answers.m.value).toBe(10);
  ok(await a.post(`/workorders/${wo.id}/status`, { status: 'done' }));
});
