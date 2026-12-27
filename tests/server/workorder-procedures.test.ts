import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { workorders } from '../../src/server/db/schema/workorders';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { download, png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let staff: Client;
let limited: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  staff = await addMember(t, a.orgId, 'full_user', { name: 'Sam Staff' });
  limited = await addMember(t, a.orgId, 'full_user', { name: 'Lee Limited', visibility: 'limited' });
});
beforeEach(() => t.clock.set('2026-12-15T15:00:00Z'));
afterAll(() => t?.close());

const box = (id: string, more = {}) => ({ id, type: 'checkbox', label: `Check ${id}`, ...more });
const procedure = async (items: object[] = [box('a', { required: true }), box('b')], more = {}) => {
  const res = await a.post('/procedures', { name: 'Roof check', items, publish: true, ...more });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const order = async (body: Record<string, unknown> = {}, c = a) => {
  const res = await c.post('/workorders', { title: 'Look at the roof', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const answer = (id: string, field: string, value: unknown, c = a) => c.send('PUT', `/workorders/${id}/procedure/answers/${field}`, { value });
const filled = async (id: string, c = a) => (await c.get(`/workorders/${id}/procedure`)).body;
const finish = (id: string, c = a) => c.post(`/workorders/${id}/status`, { status: 'done' });

test('a work order gets a procedure, which can be answered and filtered by', async () => {
  const p = await procedure();
  const wo = await order({ procedureId: p.id });
  expect(wo.procedure).toEqual({ id: p.id, name: 'Roof check', deleted: false, version: 1 });
  expect(await filled(wo.id)).toMatchObject({ id: p.id, name: 'Roof check', version: 1, items: [{ id: 'a' }, { id: 'b' }], answers: {}, correctives: [] });
  expect((await answer(wo.id, 'b', true, staff)).status).toBe(200);
  expect((await filled(wo.id)).answers).toEqual({ b: { value: true, files: [], by: expect.objectContaining({ name: 'Sam Staff' }), at: '2026-12-15T15:00:00.000Z' } });
  const filter = (op: string, values?: string[]) => `/workorders?filter=${encodeURIComponent(JSON.stringify([{ field: 'procedure', op, ...(values ? { values } : {}) }]))}`;
  expect((await a.get(filter('in', [p.id]))).body.total).toBe(1);
  const plain = await order();
  expect(plain.procedure).toBeNull();
  expect((await a.get(`/workorders/${plain.id}/procedure`)).status).toBe(404);
  expect((await a.get(filter('is_empty'))).body.items.map((w: { id: string }) => w.id)).toContain(plain.id);
  expect((await a.get(`/workorders/history?subjectType=procedure&subjectId=${p.id}&from=2026-12-14&to=2026-12-20`)).body.weeks[0]).toMatchObject({ created: 1 });
});

test('only a published procedure that still exists can be chosen', async () => {
  const draft = await procedure([box('a')], { publish: false });
  const gone = await procedure();
  await a.del(`/procedures/${gone.id}`);
  const foreign = (await (await makeOrg(t, 'Other')).post('/procedures', { name: 'Theirs', items: [box('a')], publish: true })).body;
  for (const id of [draft.id, gone.id, foreign.id]) {
    expect((await a.post('/workorders', { title: 'x', procedureId: id })).body.error).toMatchObject({ code: 'invalid', fields: { procedureId: expect.any(String) } });
  }
});

test('work is not done while required fields are missing', async () => {
  const p = await procedure([box('a', { required: true, label: 'Ladder checked' }), { id: 'c', type: 'inspection', label: 'Tiles' }, { id: 'd', type: 'text', label: 'What broke?', required: true, showIf: { field: 'c', is: ['fail'] } }]);
  const wo = await order({ procedureId: p.id });
  expect((await finish(wo.id)).body.error).toMatchObject({ code: 'invalid', message: 'Fill in “Ladder checked” first.' });
  await answer(wo.id, 'a', true);
  await answer(wo.id, 'c', 'fail');
  expect((await finish(wo.id)).body.error.message).toBe('Fill in “What broke?” first.');
  await answer(wo.id, 'c', 'pass');
  expect((await finish(wo.id)).body.status).toBe('done');
});

test('the same holds in bulk and through the main work order, which names the sub', async () => {
  const p = await procedure();
  const [one, two] = [await order({ procedureId: p.id }), await order()];
  const { results } = (await a.post('/workorders/bulk', { ids: [one.id, two.id], change: { status: 'done' } })).body;
  expect(results).toEqual([{ id: one.id, ok: false, message: 'Fill in “Check a” first.' }, { id: two.id, ok: true }]);
  const main = await order();
  const sub = await order({ parentId: main.id, procedureId: p.id });
  expect((await finish(main.id)).body.error.message).toBe(`Sub-work order #${sub.number} still has required fields to fill in.`);
  expect((await a.get(`/workorders/${main.id}`)).body.status).toBe('open');
  await answer(sub.id, 'a', true);
  expect((await finish(main.id)).body.subs[0].status).toBe('done');
});

test('answers must fit their field, can be taken back, and are locked once the work is done', async () => {
  const options = [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }];
  const p = await procedure([box('a'), { id: 'n', type: 'number', label: 'Degrees' }, { id: 'm', type: 'amount', label: 'Cost' }, { id: 'l', type: 'checklist', label: 'Parts', options }, { id: 'w', type: 'date', label: 'Seen on' }]);
  const wo = await order({ procedureId: p.id });
  for (const [field, value] of [['a', 'yes'], ['n', 'warm'], ['m', 1.5], ['l', ['z']], ['w', '2026-13-01']]) expect([field, (await answer(wo.id, field as string, value)).status]).toEqual([field, 422]);
  for (const [field, value] of [['a', true], ['n', -3.5], ['m', 1999], ['l', ['x', 'y']], ['w', '2026-12-01']]) expect([field, (await answer(wo.id, field as string, value)).status]).toEqual([field, 200]);
  expect((await answer(wo.id, 'nope', true)).status).toBe(422);
  await answer(wo.id, 'n', null);
  expect(Object.keys((await filled(wo.id)).answers).sort()).toEqual(['a', 'l', 'm', 'w']);
  await finish(wo.id);
  expect((await answer(wo.id, 'a', null)).body.error.message).toBe('Reopen this work order to change its answers.');
  expect((await a.patch(`/workorders/${wo.id}`, { version: wo.version, procedureId: null })).body.error.fields).toHaveProperty('procedureId');
  expect((await a.patch(`/workorders/${wo.id}`, { version: wo.version, procedureId: p.id, title: 'Roof' })).status).toBe(200);
});

test('two people answer different fields at the same time', async () => {
  const p = await procedure();
  const wo = await order({ procedureId: p.id });
  const both = await Promise.all([answer(wo.id, 'a', true), answer(wo.id, 'b', true, staff)]);
  expect(both.map((r) => r.status)).toEqual([200, 200]);
  expect(Object.keys((await filled(wo.id)).answers).sort()).toEqual(['a', 'b']);
  // Saving a form that was open meanwhile still works.
  expect((await a.patch(`/workorders/${wo.id}`, { version: wo.version, title: 'Roof' })).status).toBe(200);
});

test('a work order keeps its questions, while the next repeat gets the newest ones without answers', async () => {
  const p = await procedure([box('a')]);
  const wo = await order({ procedureId: p.id, dueDate: '2026-12-15', recurrence: { kind: 'daily', every: 1 } });
  await answer(wo.id, 'a', true);
  await a.patch(`/procedures/${p.id}`, { version: p.version, items: [box('a'), box('z')] });
  expect(await filled(wo.id)).toMatchObject({ version: 1, items: [{ id: 'a' }] });
  const { next } = (await finish(wo.id)).body;
  expect(await filled(next.id)).toMatchObject({ version: 2, items: [{ id: 'a' }, { id: 'z' }], answers: {} });
  await a.del(`/procedures/${p.id}`);
  const { next: last } = (await finish(next.id)).body;
  expect(await filled(last.id)).toMatchObject({ version: 2, answers: {} });
  expect((await a.get(`/workorders/${last.id}`)).body.procedure.deleted).toBe(true);
});

test('answers belong to the procedure they were given for', async () => {
  const [p, q] = [await procedure(), await procedure([box('a')], { name: 'Other check' })];
  const wo = await order({ procedureId: p.id });
  await answer(wo.id, 'a', true);
  const changed = (await a.patch(`/workorders/${wo.id}`, { version: wo.version, procedureId: q.id })).body;
  expect(changed.procedure.name).toBe('Other check');
  expect((await filled(wo.id)).answers).toEqual({});
  await a.patch(`/workorders/${wo.id}`, { version: changed.version, procedureId: p.id });
  expect((await filled(wo.id)).answers).toHaveProperty('a');
  const feed = (await a.get(`/workorders/${wo.id}/feed`)).body.items;
  expect(feed[1].changes).toEqual({ procedureId: { from: 'Roof check', to: 'Other check' } });
  expect(feed.find((e: { verb: string }) => e.verb === 'answered')).toBeTruthy();
});

test('files in answers and procedures are as visible as the work order', async () => {
  const guide = (await upload(t, a, 'guide.png', await png())).body;
  const p = await procedure([{ id: 'f', type: 'files', label: 'Photos', fileIds: [guide.id] }, { id: 's', type: 'signature', label: 'Signed' }]);
  const wo = await order({ procedureId: p.id, assigneeIds: [limited.userId] });
  const photo = (await upload(t, limited, 'roof.png', await png())).body;
  expect((await answer(wo.id, 'f', [photo.id], limited)).status).toBe(200);
  expect((await filled(wo.id)).answers.f.files).toMatchObject([{ name: 'roof.png' }]);
  expect((await filled(wo.id, limited)).files).toMatchObject([{ name: 'guide.png' }]);
  const note = (await upload(t, a, 'note.txt', Buffer.from('hello'))).body;
  expect((await answer(wo.id, 's', [note.id])).status).toBe(422);
  expect((await answer(wo.id, 'f', [crypto.randomUUID()])).status).toBe(422);
  await t.db.update(workorders).set({ createdBy: a.userId }).where(eq(workorders.id, wo.id));
  expect((await download(t, limited, photo.url)).status).toBe(200);
  await a.patch(`/workorders/${wo.id}`, { version: wo.version, assigneeIds: [] });
  expect((await download(t, limited, photo.url)).status).toBe(404);
  expect((await download(t, staff, photo.url)).status).toBe(200);
  expect((await answer(wo.id, 'f', null, limited)).status).toBe(404);
});

test('a failed check leads to a linked corrective work order', async () => {
  const p = await procedure([{ id: 'c', type: 'inspection', label: 'Tiles' }]);
  const wo = await order({ procedureId: p.id, assigneeIds: [limited.userId] });
  const fix = await order({ title: 'Replace tiles', correctiveOf: { workOrderId: wo.id, fieldId: 'c' } });
  expect(fix.correctiveOf).toEqual({ id: wo.id, number: wo.number, title: 'Look at the roof', status: 'open' });
  expect((await filled(wo.id)).correctives).toEqual([{ id: fix.id, number: fix.number, title: 'Replace tiles', status: 'open', fieldId: 'c' }]);
  expect((await filled(wo.id, limited)).correctives).toEqual([]);
  expect((await a.get(`/workorders/${wo.id}/feed`)).body.items[0]).toMatchObject({ verb: 'corrective_created', changes: { corrective: { to: fix.number } } });
  const whole = await order({ title: 'Low score', correctiveOf: { workOrderId: wo.id, fieldId: null } });
  expect((await filled(wo.id)).correctives.map((c: { fieldId: string | null }) => c.fieldId)).toEqual(['c', null]);
  expect((await a.patch(`/workorders/${whole.id}`, { version: whole.version, correctiveOf: null })).body.correctiveOf).toMatchObject({ id: wo.id });
  for (const correctiveOf of [{ workOrderId: wo.id, fieldId: 'nope' }, { workOrderId: fix.id, fieldId: null }]) expect((await a.post('/workorders', { title: 'x', correctiveOf })).status).toBe(422);
});

test('only those who may change the status fill in procedures', async () => {
  const p = await procedure();
  const wo = await order({ procedureId: p.id });
  const role = (await a.post('/roles', { name: 'Looker', permissions: ['workorder.view'] })).body;
  const looker = await addMember(t, a.orgId);
  expect((await a.patch(`/people/${looker.userId}`, { version: 1, roleId: role.id })).status).toBe(200);
  expect((await looker.get(`/workorders/${wo.id}/procedure`)).status).toBe(200);
  expect((await answer(wo.id, 'a', true, looker)).status).toBe(403);
});
