import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { files } from '../../src/server/db/schema/files';
import { memberships } from '../../src/server/db/schema/org';
import { removeUnusedFiles } from '../../src/server/modules/files/strangers';
import type { Published } from '../../src/server/core/events';
import { addMember, Client, makeOrg, testApp, type TestApp } from '../helpers/app';
import { download, png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let pat: Client;
const stranger = () => new Client(t.app);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat Example', visibility: 'limited' });
  // Does the work, but may not change what it is.
  const role = ok(await a.post('/roles', { name: 'Helper', permissions: ['workorder.view', 'workorder.change_status', 'comment.create'] }));
  await t.db.update(memberships).set({ roleId: role.id }).where(eq(memberships.id, pat.membershipId));
});
let hour = 0;
// Each test starts an hour later, so that limits reached in one do not reach into the next.
beforeEach(() => t.clock.set(new Date(Date.UTC(2026, 11, 15, 5 + 2 * hour++)).toISOString()));
afterAll(() => t?.close());

const ok = <R extends { status: number; body: any }>(res: R) => {
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
};
const order = async (body: object = {}) => ok(await a.post('/workorders', { title: 'Fix the gate', ...body }));
const share = async (id: string, body: object = {}, c = a) => ok(await c.put(`/workorders/${id}/share`, { canUpdate: true, expiresOn: null, ...body })).share;
const see = async (token: string) => ok(await stranger().get(`/public/shares/${token}`));
const say = (token: string, body: object = {}) => stranger().post(`/public/shares/${token}/comments`, { name: 'Ana Builder', body: 'On my way', ...body });
const setStatus = (token: string, status: string, name = 'Ana Builder') => stranger().post(`/public/shares/${token}/status`, { name, status });
const sendFile = (token: string, name: string, data: Buffer) => upload(t, stranger(), name, data, undefined, `/api/v1/public/shares/${token}/files`);
const feed = async (id: string) => ok(await a.get(`/workorders/${id}/feed`)).items;

test('whoever has the link sees the work and nothing more', async () => {
  const location = ok(await a.post('/locations', { name: 'Main Hall', description: 'Alarm code 1234' }));
  const photo = ok(await upload(t, a, 'gate.png', await png()));
  const hidden = ok(await upload(t, a, 'quote.txt', Buffer.from('secret price')));
  const wo = await order({ description: 'It squeaks', locationId: location.id, pictures: [photo.id], assigneeIds: [pat.userId], priority: 'high' });
  ok(await a.post(`/workorders/${wo.id}/comments`, { body: 'Offer them less', fileIds: [hidden.id] }));
  const { token } = await share(wo.id);
  const seen = await see(token);
  expect(seen).toMatchObject({ organization: { name: 'A' }, number: wo.number, title: 'Fix the gate', description: 'It squeaks', status: 'open', location: 'Main Hall', asset: null, canUpdate: true, comments: [], procedure: null });
  const all = JSON.stringify(seen);
  for (const secret of ['Offer them less', 'Alarm code', 'Pat Example', '@example.com', 'quote.txt', a.userId, wo.id]) expect(all).not.toContain(secret);

  const picture = await download(t, null, seen.pictures[0].url);
  expect([picture.status, picture.headers['x-content-type-options']]).toEqual([200, 'nosniff']);
  expect((await download(t, null, seen.pictures[0].thumbnailUrl)).status).toBe(200);
  expect((await download(t, null, `/api/v1/public/shares/${token}/files/${hidden.id}`)).status).toBe(404);
  expect((await stranger().get('/public/shares/wrong')).status).toBe(404);
  // The link opens nothing that needs signing in.
  expect((await download(t, null, `/api/v1/files/${photo.id}`)).status).toBe(401);
});

test('the procedure shows with its answers, without the people in it and without hidden questions', async () => {
  const gate = { id: 'gate', type: 'yes_no', label: 'Is it broken?', assignees: { people: [pat.userId], teams: [] } };
  const why = { id: 'why', type: 'text', label: 'Why?', showIf: { field: 'gate', is: ['yes'] } };
  const procedure = ok(await a.post('/procedures', { name: 'Gate check', items: [gate, why], publish: true }));
  const wo = await order({ procedureId: procedure.id });
  ok(await a.put(`/workorders/${wo.id}/procedure/answers/${gate.id}`, { value: 'no' }));
  const { token } = await share(wo.id);
  const { procedure: shown } = await see(token);
  expect(shown).toMatchObject({ name: 'Gate check', answers: { [gate.id]: { value: 'no', files: [] } } });
  expect(shown.items.map((i: any) => i.label)).toEqual(['Is it broken?']);
  expect(JSON.stringify(shown)).not.toContain(pat.userId);
});

test('staff choose which comments go out, and see who wrote back', async () => {
  const wo = await order({ assigneeIds: [pat.userId] });
  const { token } = await share(wo.id);
  ok(await a.post(`/workorders/${wo.id}/comments`, { body: 'Internal note' }));
  ok(await a.post(`/workorders/${wo.id}/comments`, { body: 'Please bring a ladder', shared: true }));
  const photo = ok(await sendFile(token, 'done.png', await png()));
  const answer = ok(await say(token, { fileIds: [photo.id] }));
  expect(answer.comments).toMatchObject([
    { name: expect.stringMatching(/^Admin/), guest: false, body: 'Please bring a ladder' },
    { name: 'Ana Builder', guest: true, body: 'On my way', files: [{ name: 'done.png' }] },
  ]);
  expect((await download(t, null, answer.comments[1].files[0].url)).status).toBe(200);
  expect(await feed(wo.id)).toMatchObject([
    { guest: 'Ana Builder', actor: null, comment: { body: 'On my way', shared: true, files: [{ name: 'done.png' }] } },
    { guest: null, comment: { body: 'Please bring a ladder', shared: true } },
    { comment: { body: 'Internal note', shared: false } },
    { verb: 'shared' },
    { verb: 'created' },
  ]);
  const [notice] = ok(await pat.get('/notifications')).items;
  expect(notice).toMatchObject({ type: 'commented', guest: 'Ana Builder', actor: null, detail: 'On my way' });
});

test('an outsider can only start work or put it on hold', async () => {
  const wo = await order();
  const { token } = await share(wo.id);
  expect(ok(await setStatus(token, 'in_progress')).status).toBe('in_progress');
  expect(ok(await setStatus(token, 'on_hold')).status).toBe('on_hold');
  for (const status of ['done', 'open', 'anything']) expect((await setStatus(token, status)).status, status).toBe(422);
  expect((await setStatus(token, 'in_progress', '  ')).status).toBe(422);
  const [last] = await feed(wo.id);
  expect(last).toMatchObject({ guest: 'Ana Builder', actor: null, verb: 'status_changed', changes: { status: { from: 'in_progress', to: 'on_hold' } } });
  // Finished work is for staff to reopen.
  ok(await a.post(`/workorders/${wo.id}/status`, { status: 'done' }));
  expect((await setStatus(token, 'in_progress')).status).toBe(422);
  expect((await see(token)).status).toBe('done');
});

test('a link only for looking takes nothing', async () => {
  const wo = await order();
  const { token } = await share(wo.id, { canUpdate: false });
  expect((await say(token)).status).toBe(403);
  expect((await setStatus(token, 'in_progress')).status).toBe(403);
  expect((await sendFile(token, 'a.png', await png())).status).toBe(403);
  expect((await see(token)).canUpdate).toBe(false);
});

test('stopping, running out or deleting closes the link at once', async () => {
  const wo = await order();
  const first = await share(wo.id);
  ok(await say(first.token));
  ok(await a.del(`/workorders/${wo.id}/share`));
  for (const res of [await stranger().get(`/public/shares/${first.token}`), await say(first.token), await setStatus(first.token, 'on_hold'), await sendFile(first.token, 'a.png', await png())]) expect(res.status).toBe(404);
  // A new link is for someone else: what was said to the last one is not shown.
  const second = await share(wo.id, { expiresOn: '2026-12-31' });
  expect(second.token).not.toBe(first.token);
  expect((await see(second.token)).comments).toEqual([]);

  expect((await a.put(`/workorders/${wo.id}/share`, { canUpdate: true, expiresOn: '2020-01-01' })).status).toBe(422);
  // The last day counts in the organization's own time zone.
  t.clock.set('2027-01-01T04:30:00Z');
  expect((await stranger().get(`/public/shares/${second.token}`)).status).toBe(200);
  t.clock.set('2027-01-01T05:30:00Z');
  expect((await stranger().get(`/public/shares/${second.token}`)).status).toBe(404);
  expect(ok(await a.get(`/workorders/${wo.id}/share`)).share).toMatchObject({ expired: true });
  expect(ok(await a.get(`/workorders/${wo.id}`)).shared).toBe(false);
  // More time brings the same link back.
  expect((await share(wo.id)).token).toBe(second.token);
  expect((await stranger().get(`/public/shares/${second.token}`)).status).toBe(200);
  ok(await a.del(`/workorders/${wo.id}`));
  expect((await stranger().get(`/public/shares/${second.token}`)).status).toBe(404);
});

test('only people who may edit the work can share it, and only they get the link', async () => {
  const wo = await order({ assigneeIds: [pat.userId] });
  await share(wo.id);
  expect((await pat.get(`/workorders/${wo.id}/share`)).status).toBe(403);
  expect((await pat.put(`/workorders/${wo.id}/share`, { canUpdate: true, expiresOn: null })).status).toBe(403);
  expect((await pat.del(`/workorders/${wo.id}/share`)).status).toBe(403);
  expect(ok(await pat.get(`/workorders/${wo.id}`)).shared).toBe(true);
  const other = await makeOrg(t, 'Other');
  expect((await other.get(`/workorders/${wo.id}/share`)).status).toBe(404);
  expect((await other.put(`/workorders/${wo.id}/share`, { canUpdate: true, expiresOn: null })).status).toBe(404);
});

test('a comment cannot go out when nothing is shared', async () => {
  const wo = await order();
  expect((await a.post(`/workorders/${wo.id}/comments`, { body: 'Hello', shared: true })).status).toBe(422);
});

test('what an outsider wrote can be removed by those who may edit the work', async () => {
  const wo = await order({ assigneeIds: [pat.userId] });
  const { token } = await share(wo.id);
  ok(await say(token, { body: 'Rude words' }));
  const [entry] = await feed(wo.id);
  expect((await pat.del(`/comments/${entry.comment.id}`)).status).toBe(403);
  expect((await a.patch(`/comments/${entry.comment.id}`, { body: 'Kind words' })).status).toBe(403);
  ok(await a.del(`/comments/${entry.comment.id}`));
  expect((await see(token)).comments).toEqual([]);
});

test('only files sent through this link can be added, and unused ones are removed', async () => {
  const wo = await order();
  const { token } = await share(wo.id);
  const mine = ok(await upload(t, a, 'mine.txt', Buffer.from('x')));
  const elsewhere = ok(await sendFile((await share((await order()).id)).token, 'theirs.png', await png()));
  for (const id of [mine.id, elsewhere.id]) expect((await say(token, { fileIds: [id] })).status).toBe(422);
  const left = ok(await sendFile(token, 'left.png', await png()));
  t.clock.advance(25 * 3600_000);
  await removeUnusedFiles({ db: t.db, storage: { put: async () => {}, read: async () => { throw new Error(); }, delete: async () => {} }, clock: t.clock });
  expect(await t.db.select().from(files).where(eq(files.id, left.id))).toEqual([]);
  expect(await t.db.select().from(files).where(eq(files.id, mine.id))).toHaveLength(1);
});

test('strangers cannot fill the disk or flood the comments', async () => {
  const wo = await order();
  const { token } = await share(wo.id);
  expect((await sendFile(token, 'big.txt', Buffer.alloc(15 * 1024 * 1024 + 1, 'a'))).status).toBe(422);
  let taken = 0;
  for (let i = 0; i < 25; i++) taken += Number((await say(token)).status < 300);
  expect(taken).toBe(20);
});

test('shared work can be found, and only people who may see it hear of changes', async () => {
  const wo = await order({ title: 'Only this one' });
  await order({ title: 'Not shared' });
  const heard: Published[] = [];
  t.app.events.add({ orgId: a.orgId, userId: pat.userId, send: (e) => void heard.push(e), close: () => {} });
  const { token } = await share(wo.id);
  ok(await say(token));
  ok(await setStatus(token, 'in_progress'));
  expect(heard).toEqual([]);
  const found = async (answer: string) => ok(await a.get(`/workorders?filter=${encodeURIComponent(JSON.stringify([{ field: 'shared', op: 'in', values: [answer] }]))}&search=o`)).items.map((w: any) => w.title);
  expect(await found('yes')).toContain('Only this one');
  expect(await found('yes')).not.toContain('Not shared');
  expect(await found('no')).toContain('Not shared');
});
