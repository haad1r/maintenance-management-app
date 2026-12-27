import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { assetList } from '../../src/web/pages/assets';
import { locationList } from '../../src/web/pages/locations';
import { vendorList } from '../../src/web/pages/vendors';
import { SORTS } from '../../src/web/pages/workorders/config';
import { COLUMNS } from '../../src/web/pages/workorders/TableView';
import { type Call, Fail, liveSource, loseLive, meAs, renderRoutes, sendLive, stubServer } from '../helpers/web';

afterEach(() => void vi.useRealTimers());

const at = '2026-12-15T20:40:00Z';
const pat = { id: 'p', name: 'Pat Example', avatarUrl: null, active: true };
const order = (id: string, number: number, title: string, more = {}) => ({
  id, number, title, description: '', status: 'open', priority: 'none', workType: 'reactive', location: null, asset: null, assignees: [], teams: [], estimatedMinutes: null,
  dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, parent: null, subs: [], request: null, overdue: false, unread: false, categories: [], vendors: [], parts: [], partsAvailable: null, pictures: [], files: [],
  createdBy: pat, completedAt: null, completedBy: null, createdAt: at, updatedAt: at, version: 1, ...more,
});
const serve = (items: ReturnType<typeof order>[], more: Record<string, unknown> = {}) =>
  stubServer({
    'GET /workorders/todo': (c: Call) => {
      const key = c.query.get('group')!;
      const list = key === 'all_open' ? items : [];
      return { groups: [{ key, total: list.length, items: list }] };
    },
    'GET /workorders': () => ({ items, total: items.length }),
    'GET /workorders/:id': (c: Call) => items.find((i) => c.path.endsWith(i.id)) ?? new Fail(404, 'not_found'),
    'GET /workorders/:id/feed': { items: [], total: 0 },
    'POST /workorders/:id/read': { ok: true },
    ...(more as Record<string, object>),
  });
const pause = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
const ended = () => new Fail(401, 'unauthenticated', 'Please sign in.');

// Two people saving

test('the organization’s details are not overwritten by a dialog opened before someone else saved', async () => {
  let org = { ...meAs('administrator').organization, address: 'Old street', defaultVisibility: 'full', version: 1 };
  const calls = stubServer({
    'GET /org': () => org,
    'GET /people': { items: [], total: 1 },
    'PATCH /org': (c: Call) => (c.body.version === org.version ? (org = { ...org, ...c.body, version: org.version + 1 }) : new Fail(409, 'stale', 'Someone else changed this.')),
  });
  const { user } = renderRoutes(routes, '/settings/general');
  await user.click(await screen.findByRole('button', { name: 'Edit Profile' }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.type(dialog.getByLabelText('Organization name'), ' West');
  org = { ...org, address: 'New street', version: 2 };
  act(() => sendLive({ type: 'updated', subjectType: 'organization', subjectId: 'o1' }));
  await pause(100);
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  expect(await dialog.findByText('Someone else changed this.')).toBeInTheDocument();
  expect(org.address).toBe('New street');
  await user.click(dialog.getByRole('button', { name: 'Load Latest' }));
  await waitFor(() => expect(dialog.getByLabelText('Address')).toHaveValue('New street'));
  expect(dialog.getByLabelText('Organization name')).toHaveValue('Harbor Islamic Center West');
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.filter((c) => c.method === 'PATCH').at(-1)!.body).toMatchObject({ name: 'Harbor Islamic Center West', address: 'New street', version: 2 });
});

const contact = (name: string, phone = '') => ({ name, role: '', email: '', phone });
function serveVendor(names: string[]) {
  const server = { vendor: { id: 'v1', name: 'Acme', colour: 'green', description: '', types: [], contacts: names.map((n) => contact(n)), locations: [], assets: [], parts: [], pictures: [], files: [], createdBy: null, createdAt: at, updatedAt: at, version: 1 } };
  stubServer({
    'GET /vendors': () => ({ items: [server.vendor], total: 1 }),
    'GET /vendors/v1': () => server.vendor,
    'GET /workorders': { items: [], total: 0 },
    'GET /workorders/history': { weeks: [] },
    'PATCH /vendors/v1': (c: Call) => (c.body.version === server.vendor.version ? (server.vendor = { ...server.vendor, ...c.body, version: server.vendor.version + 1 }) : new Fail(409, 'stale', 'stale')),
  });
  const theySave = async (contacts: ReturnType<typeof contact>[]) => {
    server.vendor = { ...server.vendor, contacts, version: server.vendor.version + 1 };
    act(() => sendLive({ type: 'updated', subjectType: 'vendor', subjectId: 'v1' }));
    await pause(100);
  };
  return { server, theySave };
}

test('editing a contact changes that contact, though the list moved meanwhile', async () => {
  const { server, theySave } = serveVendor(['Ann', 'Bob', 'Cid']);
  const { user } = renderRoutes(routes, '/vendors/v1');
  await user.click(await screen.findByRole('button', { name: 'Edit Bob' }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.type(dialog.getByLabelText('Phone Number'), '555');
  await theySave([contact('Bob'), contact('Cid')]);
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(server.vendor.contacts).toEqual([contact('Bob', '555'), contact('Cid')]);
});

test('a contact someone else changed is not overwritten, and deleting removes the one that was asked about', async () => {
  const { server, theySave } = serveVendor(['Ann', 'Bob', 'Cid']);
  const { user } = renderRoutes(routes, '/vendors/v1');
  await user.click(await screen.findByRole('button', { name: 'Edit Bob' }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.type(dialog.getByLabelText('Phone Number'), '555');
  await theySave([contact('Bob', '999'), contact('Cid')]);
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  expect(await dialog.findByText(/changed or removed this contact/)).toBeInTheDocument();
  expect(server.vendor.contacts[0]).toEqual(contact('Bob', '999'));
  await user.click(dialog.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: 'Delete Bob' }));
  await theySave([contact('Ann'), contact('Bob', '999'), contact('Cid')]);
  await user.click(within(screen.getByRole('dialog', { name: 'Delete Bob?' })).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(server.vendor.contacts).toEqual([contact('Ann'), contact('Cid')]));
});

// Nothing typed is lost

test('changing the view with a form open asks before discarding it', async () => {
  serve([order('w1', 1, 'Fix tap')]);
  const { user } = renderRoutes(routes, '/workorders/create');
  await user.type(await screen.findByLabelText('Title'), 'Typed a lot');
  const toTable = async () => {
    await user.click(screen.getByRole('button', { name: 'To Do View' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Table View' }));
  };
  await toTable();
  const ask = await screen.findByRole('dialog', { name: 'Discard changes?' });
  await user.click(within(ask).getByRole('button', { name: 'Keep Editing' }));
  expect(screen.getByLabelText('Title')).toHaveValue('Typed a lot');
  await toTable();
  await user.click(await screen.findByRole('button', { name: 'Discard' }));
  expect(await screen.findByRole('button', { name: 'Table View' })).toBeInTheDocument();
});

test('a list that fails to load leaves the open form alone', async () => {
  stubServer({ 'GET /locations': (c: Call) => (c.query.get('q') ? new Fail(422, 'invalid', 'That search did not work.') : { items: [], total: 0 }) });
  const { user } = renderRoutes(routes, '/locations/create');
  await user.type(await screen.findByLabelText('Description'), 'Long text');
  await user.type(screen.getByRole('searchbox'), 'roof');
  expect(await screen.findByText('That search did not work.')).toBeInTheDocument();
  expect(screen.getByLabelText('Description')).toHaveValue('Long text');
});

const roof = { id: 'l1', name: 'Roof', address: '', description: '', code: null, parent: null, path: [], childCount: 0, teams: [], vendors: [], pictures: [], files: [], createdBy: null, createdAt: at, updatedAt: at, version: 1 };

test('an edit form stays when its record is deleted by someone else', async () => {
  let exists = true;
  stubServer({ 'GET /locations': { items: [], total: 0 }, 'GET /locations/l1': () => (exists ? roof : new Fail(404, 'not_found')) });
  const { user } = renderRoutes(routes, '/locations/l1/edit');
  await user.type(await screen.findByLabelText('Description'), 'Long text');
  exists = false;
  act(() => sendLive({ type: 'deleted', subjectType: 'location', subjectId: 'l1' }));
  await pause(100);
  expect(screen.getByLabelText('Description')).toHaveValue('Long text');
});

test('the search box never blanks while the list catches up', async () => {
  stubServer({ 'GET /locations': { items: [], total: 0 } });
  const { user } = renderRoutes(routes, '/locations');
  const box = await screen.findByRole<HTMLInputElement>('searchbox');
  await user.type(box, 'pump');
  const own = Object.getOwnPropertyDescriptor(box, 'value')!;
  const written: string[] = [];
  Object.defineProperty(box, 'value', { configurable: true, get: () => own.get!.call(box), set: (v: string) => (written.push(v), own.set!.call(box, v)) });
  await pause(500);
  expect(written).not.toContain('');
  expect(box).toHaveValue('pump');
});

test('typing a different day keeps the due time', async () => {
  serve([order('w1', 1, 'Fix tap', { dueDate: '2026-12-20', dueTime: '14:30' })]);
  renderRoutes(routes, '/workorders/w1/edit');
  const form = within(await screen.findByRole('form'));
  const day = form.getByLabelText('Due Date');
  // Browsers report no date at all while one part of it is empty.
  fireEvent.change(day, { target: { value: '' } });
  fireEvent.change(day, { target: { value: '2026-12-21' } });
  expect(form.getByLabelText('Due Date time')).toHaveValue('14:30');
});

// One record only

test('a comment still being sent cannot be sent again by coming back to it', async () => {
  let finish = (_: object) => {};
  const calls = serve([order('w1', 1, 'Fix tap'), order('w2', 2, 'Fix lamp')], { 'POST /workorders/w1/comments': () => new Promise((r) => (finish = r)) });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.type(await screen.findByLabelText('Write a comment'), 'On my way');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  await user.click(screen.getByRole('link', { name: /Fix lamp/ }));
  await screen.findByRole('heading', { name: 'Fix lamp' });
  await user.click(screen.getByRole('link', { name: /Fix tap/ }));
  await screen.findByRole('heading', { name: 'Fix tap' });
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(calls.filter((c) => c.path.endsWith('/comments'))).toHaveLength(1);
  await act(async () => finish({ id: 'c1' }));
  await waitFor(() => expect(screen.getByLabelText('Write a comment')).toHaveValue(''));
});

test('hiding attachments during an upload does not leave Send switched off', async () => {
  serve([order('w1', 1, 'Fix tap')], { 'POST /files': () => new Promise(() => {}) });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.click(await screen.findByRole('button', { name: 'Attach files' }));
  await user.upload(screen.getByLabelText('Comment files'), new File(['x'], 'a.txt'));
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Attach files' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
});

// A session that ends

test('a comment written after the session ended is sent once signed in again', async () => {
  let signedIn = true;
  const calls = serve([order('w1', 1, 'Fix tap')], {
    'POST /workorders/w1/comments': () => (signedIn ? { id: 'c1' } : ended()),
    'POST /api/auth/sign-in/email': () => ((signedIn = true), {}),
  });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.type(await screen.findByLabelText('Write a comment'), 'Long comment');
  signedIn = false;
  await user.click(screen.getByRole('button', { name: 'Send' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Sign in again' }));
  await user.type(dialog.getByLabelText('Password'), 'correct horse battery{Enter}');
  await waitFor(() => expect(screen.getByLabelText('Write a comment')).toHaveValue(''));
  expect(calls.filter((c) => c.path.endsWith('/comments')).map((c) => c.body.body)).toEqual(['Long comment', 'Long comment']);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('closing the sign-in dialog keeps the comment', async () => {
  serve([order('w1', 1, 'Fix tap')], { 'POST /workorders/w1/comments': ended });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.type(await screen.findByLabelText('Write a comment'), 'Long comment');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByRole('dialog', { name: 'Sign in again' });
  await user.keyboard('{Escape}');
  expect(await screen.findByText('Please sign in.')).toBeInTheDocument();
  expect(screen.getByLabelText('Write a comment')).toHaveValue('Long comment');
});

test('someone whose access was turned off is told so', async () => {
  stubServer({ 'POST /api/auth/sign-in/email': {}, 'GET /me': ended });
  const { user } = renderRoutes(routes, '/signin');
  await user.type(await screen.findByLabelText('Email'), 'sam@example.com');
  await user.type(screen.getByLabelText('Password'), 'correct horse battery{Enter}');
  expect(await screen.findByText('Your access has been turned off. Please contact an Administrator.')).toBeInTheDocument();
});

test('live updates come back after the server refused them', async () => {
  let name = 'Roof';
  stubServer({ 'GET /locations': () => ({ items: [{ ...roof, name }], total: 1 }), 'GET /locations/l1': () => ({ ...roof, name }) });
  renderRoutes(routes, '/locations/l1');
  await screen.findByRole('heading', { name: 'Roof' });
  const first = liveSource()!;
  act(() => first.onopen?.());
  vi.useFakeTimers({ shouldAdvanceTime: true });
  act(loseLive);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(liveSource()).not.toBe(first);
  name = 'New roof';
  act(() => liveSource()!.onopen?.());
  expect(await screen.findByRole('heading', { name: 'New roof' })).toBeInTheDocument();
});

// Lists

test('every column heading that can be clicked sorts by something the page accepts', () => {
  const pages = [{ columns: COLUMNS, sorts: SORTS }, assetList, locationList, vendorList];
  for (const { columns, sorts } of pages) {
    for (const c of columns as { sort?: string }[]) if (c.sort) expect(sorts.map((s) => s.value)).toContain(c.sort);
  }
});

test('searching does not mark the work order the page opened by itself as read', async () => {
  const calls = serve([order('w1', 1, 'Fix tap', { unread: true })]);
  const { user } = renderRoutes(routes, '/workorders');
  await screen.findByRole('heading', { name: 'Fix tap' });
  await user.type(screen.getByRole('searchbox'), 'lamp');
  await waitFor(() => expect(calls.some((c) => c.query.get('q') === 'lamp')).toBe(true));
  await user.click(screen.getByRole('tab', { name: 'Done' }));
  await pause(100);
  expect(calls.filter((c) => c.path.endsWith('/read'))).toHaveLength(0);
});

test('a table page that no longer exists gives way to the last one', async () => {
  const one = order('w1', 1, 'Fix tap');
  serve([one], { 'GET /workorders': (c: Call) => ({ items: c.query.get('offset') === '25' ? [] : [one], total: 25 }) });
  renderRoutes(routes, '/workorders?view=table&page=2');
  expect(await screen.findByText('Showing 1 - 25 of 25 work orders')).toBeInTheDocument();
});

test('renaming a team or changing who sees what refreshes the lists that show it', async () => {
  let team = 'Grounds';
  let seen = 'Fix tap';
  const asset = () => ({ ...roof, teams: [{ id: 't', name: team, colour: 'green' }] });
  stubServer({ 'GET /locations': () => ({ items: [asset()], total: 1 }), 'GET /locations/l1': asset });
  const first = renderRoutes(routes, '/locations/l1');
  await screen.findByText('Grounds');
  team = 'Gardens';
  act(() => sendLive({ type: 'updated', subjectType: 'team', subjectId: 't' }));
  expect(await screen.findByText('Gardens')).toBeInTheDocument();
  first.unmount();
  serve([], { 'GET /workorders/w1': () => order('w1', 1, seen) });
  renderRoutes(routes, '/workorders/w1');
  await screen.findByRole('heading', { name: 'Fix tap' });
  seen = 'Hidden';
  act(() => sendLive({ type: 'updated', subjectType: 'organization', subjectId: 'o1' }));
  expect(await screen.findByRole('heading', { name: 'Hidden' })).toBeInTheDocument();
});
