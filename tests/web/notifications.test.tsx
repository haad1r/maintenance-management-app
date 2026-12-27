import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { type Call, Fail, renderRoutes, sendLive, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pat = { id: uuid(2), name: 'Pat Example', avatarUrl: null, active: true };
const notice = (n: number, more = {}) => ({ id: uuid(n), seq: n, type: 'assigned', actor: pat, guest: null, title: 'Fix the gate', number: 12, detail: '', path: '/support', at: '2026-12-15T20:40:00Z', read: false, ...more });

test('the bell shows how many are unread, lists them, and opens what they are about', async () => {
  let unread = 2;
  const calls = stubServer({
    'GET /notifications/unread-count': () => ({ count: unread }),
    'GET /notifications': { items: [notice(3), notice(2, { type: 'overdue', actor: null }), notice(1, { type: 'commented', detail: 'The part came', read: true })], more: false },
    'POST /notifications/read': () => ((unread = 0), { ok: true }),
  });
  const { user, router } = renderRoutes(routes, '/settings/profile');
  await user.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
  const list = await screen.findByRole('list', { name: 'Notifications' });
  expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual([
    expect.stringContaining('Pat Example assigned you to #12 Fix the gate'),
    expect.stringContaining('#12 Fix the gate is overdue'),
    expect.stringContaining('The part came'),
  ]);
  await user.click(within(list).getAllByRole('button')[0]!);
  await waitFor(() => expect(router.state.location.pathname).toBe('/support'));
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ ids: [uuid(3)] });
  expect(screen.queryByRole('list', { name: 'Notifications' })).toBeNull();
  expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
});

test('someone from outside is marked as such', async () => {
  stubServer({ 'GET /notifications/unread-count': { count: 1 }, 'GET /notifications': { items: [notice(1, { type: 'commented', actor: null, guest: 'Admin One', detail: 'Hi' })], more: false } });
  const { user } = renderRoutes(routes, '/settings/profile');
  await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
  expect(await screen.findByText('Admin One (outside) commented on #12 Fix the gate')).toBeInTheDocument();
});

test('all can be marked as read, and older ones loaded', async () => {
  const calls = stubServer({
    'GET /notifications/unread-count': { count: 1 },
    'GET /notifications': ({ query }: Call) => (query.has('before') ? { items: [notice(1, { title: 'Older' })], more: false } : { items: [notice(2)], more: true }),
    'POST /notifications/read': { ok: true },
  });
  const { user } = renderRoutes(routes, '/support');
  await user.click(await screen.findByRole('button', { name: /Notifications/ }));
  await user.click(await screen.findByRole('button', { name: 'Load More' }));
  expect(await screen.findByText(/Older/)).toBeInTheDocument();
  expect(calls.find((c) => c.query.has('before'))!.query.get('before')).toBe('2');
  await user.click(screen.getByRole('button', { name: 'Mark All as Read' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')!.body).toEqual({}));
});

test('a new one raises the number by itself', async () => {
  let unread = 0;
  stubServer({ 'GET /notifications/unread-count': () => ({ count: unread }) });
  renderRoutes(routes, '/support');
  await screen.findByRole('button', { name: 'Notifications' });
  unread = 1;
  sendLive({ type: 'assigned', subjectType: 'notification' });
  expect(await screen.findByRole('button', { name: 'Notifications, 1 unread' })).toBeInTheDocument();
});

test('a live notice does not undo a setting that is being saved', async () => {
  const items = [{ type: 'message', app: true, email: false }];
  const calls = stubServer({ 'GET /notifications/settings': { items }, 'PUT /notifications/settings': () => new Promise(() => {}) });
  const { user } = renderRoutes(routes, '/settings/notifications');
  const box = await screen.findByRole('checkbox', { name: 'New messages, by email' });
  await user.click(box);
  const before = calls.length;
  sendLive({ type: 'assigned', subjectType: 'notification' });
  await waitFor(() => expect(calls.length).toBeGreaterThan(before));
  await new Promise((r) => setTimeout(r, 50));
  expect(box).toBeChecked();
});

test('settings are changed one at a time, and go back when saving fails', async () => {
  let works = true;
  const items = [{ type: 'assigned', app: true, email: true }, { type: 'message', app: true, email: false }];
  const calls = stubServer({
    'GET /notifications/settings': { items },
    'PUT /notifications/settings': ({ body }: Call) => (works ? { items: items.map((i) => (i.type === body.type ? body : i)) } : new Fail(500, 'internal', 'It did not work.')),
  });
  const { user } = renderRoutes(routes, '/settings/notifications');
  const box = (name: string) => screen.findByRole('checkbox', { name });
  expect(await box('New messages, by email')).not.toBeChecked();
  await user.click(await box('New messages, by email'));
  await waitFor(async () => expect(await box('New messages, by email')).toBeChecked());
  expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ type: 'message', app: true, email: true });
  works = false;
  await user.click(await box('Work is assigned to me, in the app'));
  expect(await screen.findByText('It did not work.')).toBeInTheDocument();
  expect(await box('Work is assigned to me, in the app')).toBeChecked();
});
