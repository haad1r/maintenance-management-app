import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Published } from '../../src/server/core/events';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { download, png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let pat: Client;
let lee: Client;
let team: any;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  t.clock.advance(60_000);
  pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  t.clock.advance(60_000);
  lee = await addMember(t, a.orgId, 'full_user', { name: 'Lee' });
  team = (await a.post('/teams', { name: 'Grounds', members: [{ userId: a.userId, isAdmin: true }, { userId: pat.userId, isAdmin: false }] })).body;
});
afterAll(() => t?.close());

const list = async (c: Client) => (await c.get('/conversations')).body.items as any[];
const named = async (c: Client, name: string) => (await list(c)).find((x) => x.name === name);
const say = async (c: Client, id: string, body: string, more: object = {}) => {
  const res = await c.post(`/conversations/${id}/messages`, { body, ...more });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const read = async (c: Client, id: string, query = '') => (await c.get(`/conversations/${id}/messages${query}`)).body;
const unread = async (c: Client) => (await c.get('/conversations/unread-count')).body.count;
const direct = async (c: Client, other: Client) => (await c.post('/conversations', { personIds: [other.userId] })).body;

test('All Team holds everyone, with one notice for each person who joined', async () => {
  const all = await named(pat, 'All Team');
  expect(all).toMatchObject({ kind: 'all', unread: 0, muted: false, people: expect.arrayContaining([expect.objectContaining({ name: 'Pat' }), expect.objectContaining({ name: 'Lee' })]) });
  await list(a);
  const { items, more } = await read(lee, all.id);
  expect(items.map((m: any) => [m.kind, m.author.name])).toEqual([['joined', expect.stringMatching(/^Admin/)], ['joined', 'Pat'], ['joined', 'Lee']]);
  expect(more).toBe(false);
  expect(items[1].at).toBe('2026-12-15T15:01:00.000Z');
});

test('All Team goes away when the setting is off, and comes back with its messages', async () => {
  const all = await named(a, 'All Team');
  await say(pat, all.id, 'Salaam');
  const set = async (allTeamEnabled: boolean) => a.patch('/org', { version: (await a.get('/org')).body.version, allTeamEnabled });
  await set(false);
  expect(await named(a, 'All Team')).toBeUndefined();
  expect((await a.get(`/conversations/${all.id}/messages`)).status).toBe(404);
  expect((await a.post(`/conversations/${all.id}/messages`, { body: 'x' })).status).toBe(404);
  expect(await unread(a)).toBe(0);
  await set(true);
  expect((await read(a, all.id)).items.at(-1)).toMatchObject({ kind: 'message', body: 'Salaam', author: { name: 'Pat' } });
  await a.post(`/conversations/${all.id}/read`);
  await lee.post(`/conversations/${all.id}/read`);
});

test('a team conversation follows who is in the team', async () => {
  const grounds = await named(pat, 'Grounds');
  expect(grounds).toMatchObject({ kind: 'team', colour: team.colour });
  expect(grounds.people.map((p: any) => p.name).sort()).toEqual([expect.stringMatching(/^Admin/), 'Pat']);
  expect(await named(lee, 'Grounds')).toBeUndefined();
  const secret = await say(pat, grounds.id, 'Gate code changed');
  const change = async (ids: string[]) => {
    const { version } = (await a.get(`/teams/${team.id}`)).body;
    expect((await a.patch(`/teams/${team.id}`, { version, members: ids.map((userId) => ({ userId, isAdmin: userId === a.userId })) })).status).toBe(200);
  };
  await change([a.userId, pat.userId, lee.userId]);
  expect(await named(lee, 'Grounds')).toMatchObject({ unread: 0 });
  expect((await read(lee, grounds.id)).items.filter((m: any) => m.kind === 'joined' && m.author.name === 'Lee')).toHaveLength(1);
  await say(pat, grounds.id, 'Welcome');
  expect(await named(lee, 'Grounds')).toMatchObject({ unread: 1 });
  await say(lee, grounds.id, 'Thanks', { parentId: secret.id });
  await change([a.userId, pat.userId]);
  // Having been in it, and having written in it, opens nothing afterwards.
  expect(await named(lee, 'Grounds')).toBeUndefined();
  for (const url of [`/conversations/${grounds.id}`, `/conversations/${grounds.id}/messages`, `/messages/${secret.id}/thread`]) expect((await lee.get(url)).status).toBe(404);
  expect((await lee.get('/threads')).body.items).toEqual([]);
  expect((await lee.get('/messages/search?q=gate')).body.items).toEqual([]);
  expect((await pat.get('/messages/search?q=GATE')).body.items).toMatchObject([{ id: secret.id, conversation: { id: grounds.id, name: 'Grounds' } }]);
  await a.post(`/conversations/${grounds.id}/read`);
});

test('two people have one conversation, however it is started', async () => {
  const one = await direct(pat, lee);
  expect(one).toMatchObject({ kind: 'direct', name: 'Lee', people: expect.any(Array) });
  expect(await named(lee, 'Pat')).toBeUndefined();
  expect((await direct(lee, pat)).id).toBe(one.id);
  await say(pat, one.id, 'Just us');
  expect(await named(lee, 'Pat')).toMatchObject({ id: one.id, unread: 1, last: { kind: 'message', body: 'Just us', author: { name: 'Pat' } } });
  expect((await a.get(`/conversations/${one.id}`)).status).toBe(404);
  expect((await pat.post('/conversations', { personIds: [pat.userId] })).status).toBe(422);
  expect((await pat.post(`/conversations/${one.id}/leave`)).status).toBe(422);
});

test('a group is named, joined and left', async () => {
  const group = (await a.post('/conversations', { personIds: [pat.userId], name: 'Ramadan setup' })).body;
  expect(group).toMatchObject({ kind: 'group', name: 'Ramadan setup' });
  expect((await lee.get(`/conversations/${group.id}`)).status).toBe(404);
  await say(a, group.id, 'Before Lee');
  const renamed = (await pat.patch(`/conversations/${group.id}`, { name: 'Eid setup', addIds: [lee.userId] })).body;
  expect(renamed).toMatchObject({ name: 'Eid setup', people: { length: 3 } });
  expect(await named(lee, 'Eid setup')).toMatchObject({ unread: 0 });
  expect((await read(lee, group.id)).items.map((m: any) => m.kind)).toEqual(['joined', 'joined', 'message', 'joined']);
  expect((await lee.post(`/conversations/${group.id}/leave`)).status).toBe(200);
  expect((await lee.get(`/conversations/${group.id}`)).status).toBe(404);
  expect((await a.patch(`/conversations/${group.id}`, { name: '', addIds: [] })).body.name).toBe('Pat');
  const other = await makeOrg(t, 'Other');
  expect((await a.patch(`/conversations/${group.id}`, { addIds: [other.userId] })).status).toBe(422);
  expect((await a.patch(`/conversations/${(await named(a, 'All Team')).id}`, { name: 'x' })).status).toBe(422);
});

test('unread counts skip one’s own messages, notices and muted conversations', async () => {
  const c = await direct(a, lee);
  await say(lee, c.id, 'Mine');
  const before = await unread(lee);
  const first = await say(a, c.id, 'One');
  await say(a, c.id, 'Two');
  expect(await unread(lee)).toBe(before + 2);
  await lee.post(`/conversations/${c.id}/read`, { seq: first.seq });
  expect(await unread(lee)).toBe(before + 1);
  // Writing something means having read what came before.
  await say(lee, c.id, 'Seen');
  expect(await unread(lee)).toBe(before);
  // An older screen reporting late does not bring messages back.
  await lee.post(`/conversations/${c.id}/read`);
  await lee.post(`/conversations/${c.id}/read`, { seq: first.seq });
  expect(await unread(lee)).toBe(before);
  await lee.put(`/conversations/${c.id}/muted`, { muted: true });
  await say(a, c.id, 'Three');
  expect(await unread(lee)).toBe(before);
  expect((await list(lee)).find((x) => x.id === c.id)).toMatchObject({ muted: true, unread: 1 });
});

test('replies stay in their thread, which tells those who take part', async () => {
  const c = await direct(a, pat);
  const top = await say(a, c.id, 'Who has the keys?');
  await pat.post(`/conversations/${c.id}/read`);
  await a.post(`/conversations/${c.id}/read`);
  const before = await unread(a);
  const reply = await say(pat, c.id, 'I do', { parentId: top.id });
  expect((await read(a, c.id)).items).toMatchObject([{ id: top.id, replies: { count: 1 } }]);
  expect(await unread(a)).toBe(before + 1);
  expect((await a.get('/threads')).body.items).toMatchObject([{ message: { id: top.id }, conversation: { id: c.id }, unread: 1 }]);
  const thread = (await a.get(`/messages/${top.id}/thread`)).body;
  expect(thread).toMatchObject({ conversation: { id: c.id, name: 'Pat' }, parent: { body: 'Who has the keys?' }, replies: [{ body: 'I do', parentId: top.id }] });
  await a.post(`/messages/${top.id}/read`);
  expect(await unread(a)).toBe(before);
  expect((await a.post(`/conversations/${c.id}/messages`, { body: 'x', parentId: reply.id })).status).toBe(422);
  expect((await a.post(`/conversations/${(await named(a, 'All Team')).id}/messages`, { body: 'x', parentId: top.id })).status).toBe(422);
});

test('people change and delete only their own messages', async () => {
  const c = await direct(a, pat);
  const top = await say(pat, c.id, 'Tpyo');
  await say(a, c.id, 'Answer', { parentId: top.id });
  expect((await a.patch(`/messages/${top.id}`, { body: 'Not mine' })).status).toBe(403);
  expect((await a.del(`/messages/${top.id}`)).status).toBe(403);
  expect((await lee.patch(`/messages/${top.id}`, { body: 'x' })).status).toBe(404);
  expect((await pat.patch(`/messages/${top.id}`, { body: 'Typo' })).body).toMatchObject({ body: 'Typo', editedAt: expect.any(String) });
  expect((await pat.del(`/messages/${top.id}`)).status).toBe(200);
  // Its replies keep their place.
  expect((await read(a, c.id)).items.at(-1)).toMatchObject({ id: top.id, deleted: true, body: '', replies: { count: 1 } });
  const alone = await say(pat, c.id, 'Gone soon');
  await pat.del(`/messages/${alone.id}`);
  expect((await read(a, c.id)).items.some((m: any) => m.id === alone.id)).toBe(false);
  expect((await a.get('/messages/search?q=gone soon')).body.items).toEqual([]);
  const joined = (await read(a, (await named(a, 'All Team')).id)).items[0];
  expect((await a.del(`/messages/${joined.id}`)).status).toBe(403);
});

test('files in messages open only for those in the conversation', async () => {
  const c = await direct(a, pat);
  const file = (await upload(t, a, 'key.png', await png())).body;
  const sent = await say(a, c.id, '', { fileIds: [file.id] });
  expect(sent.files).toMatchObject([{ id: file.id, name: 'key.png' }]);
  expect((await download(t, pat, file.url)).status).toBe(200);
  expect((await download(t, lee, file.url)).status).toBe(404);
  expect((await lee.post(`/conversations/${(await named(lee, 'All Team')).id}/messages`, { body: 'x', fileIds: [file.id] })).status).toBe(422);
  await a.del(`/messages/${sent.id}`);
  expect((await download(t, pat, file.url)).status).toBe(404);
});

test('a message needs text or a file, and mentions only people who can read it', async () => {
  const c = await direct(a, pat);
  expect((await a.post(`/conversations/${c.id}/messages`, { body: ' ' })).status).toBe(422);
  expect((await a.post(`/conversations/${c.id}/messages`, { body: '@Lee', mentions: [lee.userId] })).body.error.fields).toHaveProperty('mentions');
  expect(await say(a, c.id, 'Hi @Pat', { mentions: [pat.userId] })).toMatchObject({ mentions: [{ name: 'Pat' }] });
});

test('older messages come a page at a time', async () => {
  const c = (await a.post('/conversations', { personIds: [pat.userId], name: 'Long' })).body;
  const sent = [];
  for (let i = 0; i < 6; i++) sent.push(await say(a, c.id, `m${i}`));
  const page = await read(a, c.id, '?limit=2');
  expect([page.items.map((m: any) => m.body), page.more]).toEqual([['m4', 'm5'], true]);
  const older = await read(a, c.id, `?limit=2&before=${page.items[0].seq}`);
  expect(older.items.map((m: any) => m.body)).toEqual(['m2', 'm3']);
  const from = await read(a, c.id, `?limit=2&since=${sent[1].seq}`);
  expect([from.items.map((m: any) => m.body), from.more]).toEqual([['m1', 'm2', 'm3', 'm4', 'm5'], true]);
});

test('only people in a conversation hear that something happened in it', async () => {
  const heard: Record<string, string[]> = { a: [], pat: [], lee: [] };
  const stop = Object.entries({ a, pat, lee }).map(([who, c]) => t.app.events.add({ orgId: c.orgId, userId: c.userId, close: () => {}, send: (e) => heard[who]!.push(`${e.subjectType}:${(e as Published).subjectId}`) }));
  const c = await direct(a, pat);
  await say(a, c.id, 'Psst');
  stop.forEach((s) => s());
  expect(heard.pat).toContain(`conversation:${c.id}`);
  expect(heard.lee).toEqual([]);
});

test('those who may not use messages are in none of them', async () => {
  const requester = await addMember(t, a.orgId, 'requester', { name: 'Rae' });
  for (const url of ['/conversations', '/conversations/unread-count', '/conversations/people', '/threads', '/messages/search?q=a']) expect((await requester.get(url)).status).toBe(403);
  expect((await named(a, 'All Team')).people.map((p: any) => p.name)).not.toContain('Rae');
  expect((await a.post('/conversations', { personIds: [requester.userId] })).status).toBe(422);
  expect((await a.get('/conversations/people')).body.items.map((p: any) => p.name)).toEqual(['Lee', 'Pat']);
});
