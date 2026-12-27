import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Published } from '../../src/server/core/events';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { download, png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let b: Client;
let p: Client;
let limited: Client;
let wo: any;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
  p = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  limited = await addMember(t, a.orgId, 'full_user', { name: 'Lee', visibility: 'limited' });
  wo = (await a.post('/workorders', { title: 'Talk here' })).body;
});
afterAll(() => t?.close());

const feed = async (id = wo.id, c = a, query = '') => (await c.get(`/workorders/${id}/feed${query}`)).body;
const comment = (c: Client, body: object, id = wo.id) => c.post(`/workorders/${id}/comments`, body);

test('comments and changes appear together, newest first, in pages', async () => {
  await comment(p, { body: 'On my way', mentions: [a.userId] });
  await a.patch(`/workorders/${wo.id}`, { version: 1, priority: 'high' });
  const { items, total } = await feed();
  expect(items.map((i: any) => i.kind)).toEqual(['change', 'comment', 'change']);
  expect(items[0]).toMatchObject({ verb: 'updated', changes: { priority: { from: 'none', to: 'high' } }, actor: { name: expect.any(String) } });
  expect(items[1]).toMatchObject({ actor: { name: 'Pat' }, comment: { body: 'On my way', mentions: [{ id: a.userId }], files: [], editedAt: null } });
  expect(total).toBe(3);
  expect((await feed(wo.id, a, '?limit=1&offset=1')).items.map((i: any) => i.kind)).toEqual(['comment']);
});

test('text is kept exactly as typed, including anything that looks like a page', async () => {
  const body = '<script>alert(1)</script> & "quotes"';
  expect((await comment(a, { body })).body.comment.body).toBe(body);
  expect((await feed()).items[0].comment.body).toBe(body);
});

test('a comment needs text or a file, and at most 5,000 characters', async () => {
  expect((await comment(a, { body: '  ' })).status).toBe(422);
  expect((await comment(a, { body: 'x'.repeat(5001) })).status).toBe(422);
  const file = (await upload(t, a, 'c.png', await png())).body;
  const res = await comment(a, { body: '', fileIds: [file.id] });
  expect(res.status).toBe(201);
  expect(res.body.comment.files[0].id).toBe(file.id);
});

test('people edit and delete only their own comments', async () => {
  const { id } = (await comment(p, { body: 'Frist' })).body.comment;
  expect((await a.patch(`/comments/${id}`, { body: 'Changed' })).status).toBe(403);
  expect((await a.del(`/comments/${id}`)).status).toBe(403);
  expect((await b.patch(`/comments/${id}`, { body: 'Changed' })).status).toBe(404);
  const edited = (await p.patch(`/comments/${id}`, { body: 'First' })).body;
  expect(edited.comment.body).toBe('First');
  expect(edited.comment.editedAt).toBeTruthy();
  expect((await p.del(`/comments/${id}`)).status).toBe(200);
  expect((await feed()).items.some((i: any) => i.comment?.id === id)).toBe(false);
});

test('a hidden work order cannot be read or commented on, and its comment files stay hidden', async () => {
  const file = (await upload(t, a, 'd.png', await png())).body;
  const { id } = (await comment(a, { body: 'see file', fileIds: [file.id] })).body.comment;
  expect((await limited.get(`/workorders/${wo.id}/feed`)).status).toBe(404);
  expect((await comment(limited, { body: 'hi' })).status).toBe(404);
  expect((await comment(b, { body: 'hi' })).status).toBe(404);
  expect((await limited.patch(`/comments/${id}`, { body: 'x' })).status).toBe(404);
  expect((await download(t, limited, file.url)).status).toBe(404);
  expect((await download(t, p, file.url)).status).toBe(200);
});

test('only people who can see the work order can be mentioned', async () => {
  expect((await comment(a, { body: '@Lee', mentions: [limited.userId] })).status).toBe(422);
  expect((await comment(a, { body: '@stranger', mentions: [b.userId] })).status).toBe(422);
});

test('a comment tells only people who can see the work order', async () => {
  const received: Record<string, Published[]> = {};
  const stops = [a, p, limited].map((c) =>
    t.app.events.add({ orgId: a.orgId, userId: c.userId, send: (e) => e.subjectType === 'workorder' && (received[c.userId] ??= []).push(e), close() {} }),
  );
  await comment(a, { body: 'news' });
  for (const stop of stops) stop();
  expect(received[p.userId]).toEqual([{ type: 'commented', subjectType: 'workorder', subjectId: wo.id }]);
  expect(received[a.userId]).toHaveLength(1);
  expect(received[limited.userId]).toBeUndefined();
});
