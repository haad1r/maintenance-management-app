import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ALL_PERMISSIONS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { type Call, Fail, meAs, renderRoutes, sendLive, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = (id: string, name: string) => ({ id, name, avatarUrl: null, active: true });
const sam = person('u1', 'Sam Sample');
const pat = person(uuid(2), 'Pat Example');
const lee = person(uuid(3), 'Lee Demo');
const message = (seq: number, body: string, more = {}) => ({
  id: uuid(100 + seq), seq, kind: 'message', author: pat, body, mentions: [], files: [], at: '2026-12-15T20:40:00Z', editedAt: null, parentId: null, replies: { count: 0, lastAt: null }, deleted: false, ...more,
});
const joined = (seq: number, author = pat) => message(seq, '', { kind: 'joined', author });
const conversation = (n: number, name: string, more = {}) => ({ id: uuid(n), kind: 'all', name, ownName: '', colour: null, people: [lee, pat, sam], last: joined(1), unread: 0, muted: false, ...more });
const ALL = conversation(10, 'All Team');
const GROUP = conversation(11, 'Kitchen crew', { kind: 'group', ownName: 'Kitchen crew', last: message(4, 'The sink is fixed') });

function serve(more: Record<string, object> = {}) {
  return stubServer({
    'GET /conversations': { items: [ALL, GROUP] },
    [`GET /conversations/${uuid(10)}`]: ALL,
    [`GET /conversations/${uuid(11)}`]: GROUP,
    'GET /conversations/people': { items: [lee, pat] },
    'GET /conversations/:id/messages': { items: [joined(1), message(2, 'Good morning')], more: false },
    'POST /conversations/:id/messages': (call: Call) => message(50, call.body.body, { author: sam }),
    'POST /conversations/:id/read': { ok: true },
    'PUT /conversations/:id/muted': { ok: true },
    'POST /conversations': GROUP,
    'POST /messages/:id/read': { ok: true },
    'GET /messages/search': { items: [] },
    ...more,
  });
}
const sent = (calls: Call[], path: RegExp, method = 'POST') => calls.filter((c) => c.method === method && path.test(c.path)).map((c) => c.body);
const box = () => screen.findByRole('textbox', { name: 'Write a message' });
const open = (n = 10) => renderRoutes(routes, `/messages/${uuid(n)}`);

test('the newest conversation opens by itself, next to the list', async () => {
  serve();
  const { router } = renderRoutes(routes, '/messages');
  await waitFor(() => expect(router.state.location.pathname).toBe(`/messages/${uuid(10)}`));
  expect(screen.getByRole('heading', { name: 'Messages', level: 1 })).toBeInTheDocument();
  const list = screen.getByRole('region', { name: 'Conversations' });
  await waitFor(() => expect(within(list).getByRole('link', { name: /All Team/ })).toHaveAttribute('aria-current', 'true'));
  expect(within(list).getByText('Pat Example joined Harbor Islamic Center')).toBeInTheDocument();
  expect(within(list).getByText('Pat Example: The sink is fixed')).toBeInTheDocument();
  const log = await screen.findByRole('log');
  expect(await within(log).findByText('Good morning')).toBeInTheDocument();
  expect(within(log).getByText('Joined Harbor Islamic Center')).toBeInTheDocument();
});

test('Enter sends and Shift with Enter starts a new line', async () => {
  const calls = serve();
  const { user } = open();
  const send = await screen.findByRole('button', { name: 'Send' });
  expect(send).toBeDisabled();
  await user.type(await box(), 'One{Shift>}{Enter}{/Shift}Two{Enter}');
  await waitFor(() => expect(sent(calls, /messages$/)).toEqual([{ body: 'One\nTwo', mentions: [], fileIds: [], parentId: null }]));
  await waitFor(async () => expect(await box()).toHaveValue(''));
  expect(await box()).toHaveFocus();
});

test('nothing typed is lost when sending fails or when looking elsewhere', async () => {
  let works = false;
  serve({ 'POST /conversations/:id/messages': () => (works ? message(50, 'Hello') : new Fail(500, 'internal', 'It did not work.')) });
  const { user, router } = open();
  await user.type(await box(), 'Hello{Enter}');
  expect(await screen.findByText('It did not work.')).toBeInTheDocument();
  expect(await box()).toHaveValue('Hello');
  await user.click(within(screen.getByRole('region', { name: 'Conversations' })).getByRole('link', { name: /Kitchen crew/ }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/messages/${uuid(11)}`));
  await waitFor(async () => expect(await box()).toHaveValue(''));
  await user.click(within(screen.getByRole('region', { name: 'Conversations' })).getByRole('link', { name: /All Team/ }));
  await waitFor(async () => expect(await box()).toHaveValue('Hello'));
  works = true;
  await user.click(await screen.findByRole('button', { name: 'Send' }));
  await waitFor(async () => expect(await box()).toHaveValue(''));
});

test('what is typed while a message is on its way stays', async () => {
  let arrive = () => {};
  const calls = serve({ 'POST /conversations/:id/messages': () => new Promise((done) => (arrive = () => done(message(50, 'First')))) });
  const { user } = open();
  await user.type(await box(), 'First{Enter}');
  await user.type(await box(), ' second');
  await waitFor(() => expect(sent(calls, /messages$/)).toHaveLength(1));
  arrive();
  await waitFor(async () => expect(await box()).toHaveValue(' second'));
});

test('files and mentions go along', async () => {
  const file = { id: uuid(70), name: 'sink.pdf', url: '/api/v1/files/x', thumbnailUrl: null, type: 'application/pdf', size: 2048 };
  const calls = serve({ 'POST /files': file });
  const { user } = open(11);
  await user.type(await box(), 'Look @');
  await user.click(await screen.findByRole('option', { name: 'Pat Example' }));
  await waitFor(async () => expect(await box()).toHaveValue('Look @Pat Example '));
  await user.click(screen.getByRole('button', { name: 'Attach files' }));
  await user.upload(await screen.findByLabelText('Message files'), new File(['x'], 'sink.pdf'));
  await screen.findByText('sink.pdf');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(sent(calls, /messages$/)).toEqual([{ body: 'Look @Pat Example', mentions: [pat.id], fileIds: [file.id], parentId: null }]));
});

test('older messages are added on scrolling up, and stay when something new arrives', async () => {
  let news = false;
  const calls = serve({
    'GET /conversations/:id/messages': ({ query }: Call) => {
      if (query.has('before')) return { items: [message(1, 'Long ago')], more: false };
      if (query.get('since') === '1') return { items: [message(1, 'Long ago'), message(2, 'Good morning'), ...(news ? [message(3, 'Fresh')] : [])], more: false };
      return { items: [message(2, 'Good morning')], more: true };
    },
  });
  open();
  await screen.findByText('Good morning');
  fireEvent.scroll(screen.getByRole('log'));
  expect(await screen.findByText('Long ago')).toBeInTheDocument();
  expect(calls.find((c) => c.query.has('before'))!.query.get('before')).toBe('2');
  news = true;
  sendLive({ subjectType: 'conversation' });
  expect(await screen.findByText('Fresh')).toBeInTheDocument();
  expect(screen.getByText('Long ago')).toBeInTheDocument();
});

test('opening a conversation clears its unread number', async () => {
  let unread = 2;
  const calls = serve({
    'GET /conversations': () => ({ items: [{ ...ALL, unread }, GROUP] }),
    [`GET /conversations/${uuid(10)}`]: () => ({ ...ALL, unread }),
    'GET /conversations/unread-count': () => ({ count: unread }),
    'POST /conversations/:id/read': () => ((unread = 0), { ok: true }),
  });
  const { user } = renderRoutes(routes, `/messages/${uuid(11)}`);
  const badge = () => within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('img', { name: '2 unread' });
  await waitFor(() => expect(badge()).toBeInTheDocument());
  await user.click(await screen.findByRole('link', { name: /All Team/ }));
  await waitFor(() => expect(sent(calls, /read$/)).toEqual([{ seq: 2 }]));
  await waitFor(() => expect(badge()).toBeNull());
});

test('replies are kept in a thread of their own', async () => {
  const parent = message(2, 'Who has the key?', { replies: { count: 1, lastAt: '2026-12-15T21:00:00Z' } });
  const ref = { id: uuid(10), name: 'All Team', kind: 'all' };
  const calls = serve({
    'GET /conversations/:id/messages': { items: [parent], more: false },
    'GET /messages/:id/thread': { conversation: ref, parent, replies: [message(5, 'I do', { author: lee, parentId: parent.id })] },
    'GET /threads': { items: [{ message: parent, conversation: ref, unread: 1 }] },
  });
  const { user, router } = open();
  await user.click(await screen.findByRole('link', { name: '1 reply' }));
  expect(router.state.location.pathname).toBe(`/messages/threads/${parent.id}`);
  expect(await screen.findByText('I do')).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Threads' })).getByRole('link', { name: /Who has the key/ })).toHaveAttribute('aria-current', 'true');
  await waitFor(() => expect(sent(calls, /^\/messages\/.*read$/)).toEqual([{ seq: 5 }]));
  await user.type(await screen.findByRole('textbox', { name: 'Write a reply' }), 'Thanks{Enter}');
  await waitFor(() => expect(sent(calls, /messages$/)).toEqual([{ body: 'Thanks', mentions: [], fileIds: [], parentId: parent.id }]));
});

test('a conversation can be muted, and its information shows who is in it', async () => {
  const calls = serve();
  const { user } = open(11);
  await user.click(await screen.findByRole('button', { name: 'Mute' }));
  await waitFor(() => expect(sent(calls, /muted$/, 'PUT')).toEqual([{ muted: true }]));
  await user.click(screen.getByRole('button', { name: 'View Conversation Information' }));
  const info = await screen.findByRole('dialog', { name: 'Conversation Information' });
  expect(within(info).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['LDLee Demo', 'PEPat Example', 'SSSam Sample (you)']);
});

test('a group can be renamed, added to and left', async () => {
  const calls = serve({ 'PATCH /conversations/:id': GROUP, 'POST /conversations/:id/leave': { ok: true }, 'GET /conversations/people': { items: [lee, pat, person(uuid(4), 'Kim New')] } });
  const { user, router } = open(11);
  await user.click(await screen.findByRole('button', { name: 'View Conversation Information' }));
  const info = await screen.findByRole('dialog', { name: 'Conversation Information' });
  const name = within(info).getByRole('textbox', { name: 'Name' });
  await user.clear(name);
  await user.type(name, 'Cooks');
  await user.click(within(info).getByRole('button', { name: 'Add People' }));
  // Those already in it are not offered again.
  expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['KNKim New']);
  await user.click(screen.getByRole('option', { name: 'Kim New' }));
  await user.keyboard('{Escape}');
  await user.click(within(info).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent(calls, /./, 'PATCH')).toEqual([{ name: 'Cooks', addIds: [uuid(4)] }]));
  await user.click(await screen.findByRole('button', { name: 'Conversation actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Leave' }));
  await user.click(await screen.findByRole('button', { name: 'Leave' }));
  await waitFor(() => expect(sent(calls, /leave$/)).toHaveLength(1));
  await waitFor(() => expect(router.state.location.pathname).not.toBe(`/messages/${uuid(11)}`));
});

test('a new message goes to one person, or to a group with a name', async () => {
  const calls = serve();
  const { user, router } = open();
  await user.click(await screen.findByRole('button', { name: 'New Message' }));
  const dialog = await screen.findByRole('dialog', { name: 'New Message' });
  expect(within(dialog).getByRole('button', { name: 'Start' })).toBeDisabled();
  await user.click(within(dialog).getByRole('button', { name: 'To' }));
  await user.click(await screen.findByRole('option', { name: 'Lee Demo' }));
  expect(within(dialog).queryByRole('textbox', { name: /Group name/ })).toBeNull();
  await user.click(screen.getByRole('option', { name: 'Pat Example' }));
  await user.keyboard('{Escape}');
  await user.type(await within(dialog).findByRole('textbox', { name: /Group name/ }), 'Kitchen crew');
  await user.click(within(dialog).getByRole('button', { name: 'Start' }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/messages/${uuid(11)}`));
  expect(sent(calls, /^\/conversations$/)).toEqual([{ personIds: [lee.id, pat.id], name: 'Kitchen crew' }]);
});

test('Ctrl with K searches conversations, people and messages', async () => {
  const found = { ...message(3, 'The kettle leaks'), conversation: { id: uuid(11), name: 'Kitchen crew', kind: 'group' } };
  const calls = serve({ 'GET /messages/search': { items: [found] } });
  const { user, router } = open();
  await box();
  await user.keyboard('{Control>}k{/Control}');
  const search = screen.getByRole('combobox', { name: 'Search or start a new message' });
  expect(search).toHaveFocus();
  await user.type(search, 'ke');
  await user.click(await screen.findByRole('option', { name: /The kettle leaks/ }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/messages/${uuid(11)}`));
  await user.type(search, 'lee');
  expect(await screen.findByRole('option', { name: 'Lee Demo' })).toBeInTheDocument();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(sent(calls, /^\/conversations$/)).toEqual([{ personIds: [lee.id] }]));
});

test('own messages can be edited and deleted, others’ cannot', async () => {
  const mine = message(3, 'My mistake', { author: sam });
  const calls = serve({ 'GET /conversations/:id/messages': { items: [message(2, 'Good morning'), mine], more: false }, 'PATCH /messages/:id': mine, 'DELETE /messages/:id': { ok: true } });
  const { user } = open();
  await user.click(await screen.findByRole('button', { name: 'Message actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
  const edit = screen.getByRole('textbox', { name: 'Edit message' });
  await user.clear(edit);
  await user.type(edit, 'Better');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent(calls, /./, 'PATCH')).toEqual([{ body: 'Better' }]));
  await user.click(await screen.findByRole('button', { name: 'Message actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
});

test('a conversation one is no longer in says so', async () => {
  serve({ [`GET /conversations/${uuid(10)}`]: new Fail(404, 'not_found') });
  open();
  expect(await screen.findByText('You are not in this conversation.')).toBeInTheDocument();
});

test('messages are not offered to those who may not use them', async () => {
  serve({ 'GET /me': meAs('full_user', ALL_PERMISSIONS.filter((p) => p !== 'message.use')) });
  renderRoutes(routes, '/messages');
  expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Messages' })).toBeNull();
});

test('a quick run of messages does not keep the list from catching up', async () => {
  let asked = 0;
  const calls = serve({ 'GET /conversations': async () => {
    const text = `Note ${++asked}`;
    await new Promise((r) => setTimeout(r, 60));
    return { items: [{ ...ALL, last: message(9, text) }, GROUP] };
  } });
  open();
  await screen.findByText('Pat Example: Note 1');
  // Closer together than the answers take to arrive.
  let caughtUp = false;
  for (let i = 0; i < 15; i++) {
    sendLive({ type: 'messages_changed', subjectType: 'conversation' });
    await new Promise((r) => setTimeout(r, 30));
    caughtUp ||= screen.queryByText('Pat Example: Note 1') === null;
  }
  expect(caughtUp).toBe(true);
  // The last event still counts.
  await waitFor(() => expect(screen.getByText(`Pat Example: Note ${asked}`)).toBeInTheDocument());
  expect(calls.filter((c) => c.path === '/conversations').length).toBeLessThan(13);
});

test('reading fetches the numbers again, not the messages', async () => {
  const calls = serve();
  open();
  await screen.findByText('Good morning');
  const count = (path: RegExp) => calls.filter((c) => c.method === 'GET' && path.test(c.path)).length;
  const before = [count(/unread-count/), count(/messages$/), count(/people$/)];
  sendLive({ type: 'read', subjectType: 'conversation' });
  await waitFor(() => expect(count(/unread-count/)).toBeGreaterThan(before[0]!));
  expect([count(/messages$/), count(/people$/)]).toEqual(before.slice(1));
});
