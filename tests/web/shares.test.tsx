import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { type Call, Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const wo = (more = {}) => ({
  id: uuid(1), number: 12, title: 'Fix the gate', description: '', status: 'open', priority: 'none', workType: 'reactive', location: null, asset: null, assignees: [], teams: [], estimatedMinutes: null,
  dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, request: null, correctiveOf: null, procedure: null, template: null, parent: null, subs: [], overdue: false, unread: false, shared: false,
  categories: [], vendors: [], parts: [], partsAvailable: null, pictures: [], files: [], createdBy: { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true }, completedAt: null, completedBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1, ...more,
});
const link = (more = {}) => ({ token: 'tok', canUpdate: true, expiresOn: null, expired: false, createdAt: '2026-12-15T20:40:00Z', ...more });
const page = (more: object = {}, feed: object[] = []) => ({
  'GET /workorders/todo': { groups: [] }, 'GET /workorders/:id': wo(more), 'GET /workorders/:id/feed': { items: feed, total: feed.length }, 'POST /workorders/:id/read': { ok: true },
});
const open = `/workorders/${uuid(1)}`;

test('staff make a link, copy it, and stop sharing', async () => {
  let share: object | null = null;
  const calls = stubServer({
    ...page(),
    'GET /workorders/:id/share': () => ({ share }),
    'PUT /workorders/:id/share': ({ body }: Call) => ({ share: (share = link(body)) }),
    'DELETE /workorders/:id/share': () => ((share = null), { ok: true }),
  });
  const { user } = renderRoutes(routes, open);
  await user.click(await screen.findByRole('button', { name: 'Share Externally' }));
  const dialog = await screen.findByRole('dialog', { name: 'Share Externally' });
  await user.click(await within(dialog).findByRole('checkbox', { name: /comment, add pictures/ }));
  fireEvent.change(within(dialog).getByLabelText('Last day'), { target: { value: '2027-01-31' } });
  await user.click(within(dialog).getByRole('button', { name: 'Create Link' }));
  expect(await within(dialog).findByLabelText('Link')).toHaveValue('http://localhost:3000/shared/tok');
  expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ canUpdate: false, expiresOn: '2027-01-31' });
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await user.click(within(dialog).getByRole('button', { name: 'Copy Link' }));
  expect(write).toHaveBeenCalledWith('http://localhost:3000/shared/tok');
  // A change is kept with its own button.
  await user.click(within(dialog).getByRole('checkbox', { name: /comment, add pictures/ }));
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ canUpdate: true, expiresOn: '2027-01-31' }));
  await user.click(await within(dialog).findByRole('button', { name: 'Stop Sharing' }));
  expect(await within(dialog).findByRole('button', { name: 'Create Link' })).toBeInTheDocument();
});

test('those who may not edit the work are not offered to share it', async () => {
  stubServer({ ...page(), 'GET /me': meAs('full_user', ['workorder.view', 'workorder.change_status']) });
  renderRoutes(routes, open);
  expect(await screen.findByRole('radio', { name: 'In Progress' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share Externally' })).toBeNull();
});

test('a comment stays inside unless it is sent out on purpose', async () => {
  const entry = (n: number, more: object) => ({ kind: 'comment', seq: n, actor: null, guest: null, at: '2026-12-15T20:40:00Z', comment: { id: uuid(n), body: `Comment ${n}`, mentions: [], files: [], editedAt: null, shared: false }, ...more });
  const calls = stubServer({
    ...page({ shared: true }, [entry(9, { guest: 'Ana Builder', comment: { id: uuid(9), body: 'On my way', mentions: [], files: [], editedAt: null, shared: true } })]),
    'POST /workorders/:id/comments': entry(10, {}),
  });
  const { user } = renderRoutes(routes, open);
  const list = await screen.findByRole('list', { name: 'Comments and changes' });
  expect(list).toHaveTextContent(/Ana Builder.*Outside.*On my way/);
  const write = async (text: string) => {
    await user.type(screen.getByLabelText('Write a comment'), text);
    await user.click(screen.getByRole('button', { name: 'Send' }));
  };
  const sent = () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/comments')).map((c) => [c.body.body, c.body.shared]);
  await write('Inside');
  await waitFor(() => expect(sent()).toEqual([['Inside', false]]));
  await user.click(screen.getByRole('checkbox', { name: 'Also show this outside' }));
  await write('Outside');
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toEqual(['Outside', true]);
  // The next one is inside again.
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Also show this outside' })).not.toBeChecked());
  // What an outsider wrote can be deleted but not changed.
  await user.click(within(list).getByRole('button', { name: 'Comment actions' }));
  expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Delete']);
});

const seen = (more = {}) => ({
  organization: { name: 'Harbor Islamic Center', hasLogo: false, timeZone: 'America/New_York', dateFormat: 'MM/DD/YYYY' },
  canUpdate: true, number: 12, title: 'Fix the gate', description: 'It squeaks', status: 'open', priority: 'high', dueDate: '2026-12-20', dueTime: '15:00', startDate: null, startTime: null, overdue: false,
  location: 'Main Hall', asset: null, pictures: [], files: [],
  procedure: { name: 'Gate check', files: [], answers: { a: { value: true, files: [] } }, items: [{ id: 'a', type: 'checkbox', label: 'Oil the hinges', showIf: null, description: '', link: '', fileIds: [], required: false, assignees: { people: [], teams: [] }, options: [], scores: {} }] },
  comments: [{ id: uuid(8), name: 'Sam Sample', guest: false, body: 'Please bring a ladder', files: [], at: '2026-12-15T20:40:00Z' }], ...more,
});

test('an outsider gives a name once, sees the work, writes and starts it', async () => {
  let now = seen();
  const calls = stubServer({
    'GET /me': new Fail(401, 'unauthenticated'),
    'GET /public/shares/tok': () => now,
    'POST /public/shares/tok/comments': ({ body }: Call) => (now = seen({ comments: [...now.comments, { id: uuid(9), name: body.name, guest: true, body: body.body, files: [], at: '2026-12-15T20:41:00Z' }] })),
    'POST /public/shares/tok/status': ({ body }: Call) => (now = { ...now, status: body.status }),
  });
  const first = renderRoutes(routes, '/shared/tok');
  const { user } = first;
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(await screen.findByText('Enter your name.')).toBeInTheDocument();
  expect(screen.queryByText('It squeaks')).toBeNull();
  await user.type(screen.getByLabelText('Your Name'), 'Ana Builder');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('heading', { name: 'Fix the gate' })).toBeInTheDocument();
  for (const text of ['It squeaks', 'Main Hall', /12\/20\/2026, 3:00 PM/, 'Please bring a ladder', 'Gate check']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  expect(screen.getByRole('checkbox', { name: 'Oil the hinges' })).toBeDisabled();
  // Only staff carry the organization's name.
  const said = () => within(screen.getByRole('list', { name: 'Comments' })).getAllByRole('listitem').map((li) => li.textContent!.includes('Harbor Islamic Center'));
  expect(said()).toEqual([true]);

  await user.type(screen.getByLabelText('Write a comment'), 'On my way');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('On my way', { selector: 'p' })).toBeInTheDocument();
  expect(said()).toEqual([true, false]);
  expect(screen.getByLabelText('Write a comment')).toHaveValue('');
  expect(calls.find((c) => c.path.endsWith('/comments'))!.body).toEqual({ name: 'Ana Builder', body: 'On my way', fileIds: [] });
  expect(screen.getAllByRole('radio').map((b) => b.textContent)).toEqual(['On Hold', 'In Progress']);
  await user.click(screen.getByRole('radio', { name: 'In Progress' }));
  await waitFor(() => expect(screen.getByRole('radio', { name: 'In Progress' })).toBeChecked());
  expect(calls.find((c) => c.path.endsWith('/status'))!.body).toEqual({ name: 'Ana Builder', status: 'in_progress' });
  // The name is remembered on this device.
  first.unmount();
  renderRoutes(routes, '/shared/tok');
  expect(await screen.findByRole('heading', { name: 'Fix the gate' })).toBeInTheDocument();
});

test('a link only for looking has nothing to fill in, and finished work has no buttons', async () => {
  localStorage.setItem('hic:guest-name', 'Ana Builder');
  stubServer({ 'GET /public/shares/tok': seen({ canUpdate: false }) });
  const first = renderRoutes(routes, '/shared/tok');
  expect(await screen.findByText('It squeaks')).toBeInTheDocument();
  expect(screen.queryByLabelText('Write a comment')).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByText('Open')).toBeInTheDocument();
  first.unmount();
  stubServer({ 'GET /public/shares/tok': seen({ status: 'done' }) });
  renderRoutes(routes, '/shared/tok');
  expect(await screen.findByText('Done')).toBeInTheDocument();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByLabelText('Write a comment')).toBeInTheDocument();
});

test('a link that stopped says so and offers nothing else', async () => {
  stubServer({ 'GET /public/shares/tok': new Fail(404, 'not_found') });
  renderRoutes(routes, '/shared/tok');
  expect(await screen.findByText('This work order is not shared any more')).toBeInTheDocument();
  expect(screen.queryByLabelText('Your Name')).toBeNull();
});
