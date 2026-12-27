import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { type Call, Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ana = { id: uuid(90), name: 'Ana Asker', avatarUrl: null, active: true };
const me = { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true };
const lobby = { id: uuid(80), name: 'Lobby', deleted: false };
const picture = { id: uuid(70), name: 'door.jpg', type: 'image/jpeg', size: 10, url: '/f/70', thumbnailUrl: '/f/70/thumbnail' };
const request = (n: number, title: string, more = {}) => ({
  id: uuid(n), number: n, title, description: '', priority: 'none', status: 'pending', location: null, asset: null, pictures: [], files: [], contact: '', portal: null,
  declineReason: null, decidedBy: null, decidedAt: null, workOrder: null, createdBy: ana, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1, ...more,
});
type R = ReturnType<typeof request>;
const door = request(5, 'Door sticks', { location: lobby, description: 'Hard to open', priority: 'high', pictures: [picture] });

function serve(list: R[], more: Record<string, unknown> = {}) {
  return stubServer({
    'GET /requests': (c: Call) => {
      const [status] = (JSON.parse(c.query.get('filter')!) as { field: string; values: string[] }[]).filter((f) => f.field === 'status').at(-1)!.values;
      const items = list.filter((r) => r.status === status);
      return { items, total: items.length };
    },
    'GET /requests/:id': (c: Call) => list.find((r) => r.id === c.path.split('/')[2]),
    ...more,
  });
}

test('requests are grouped by what was decided, and the first opens', async () => {
  const fan = request(3, 'Fan noise', { status: 'approved', decidedBy: me, decidedAt: '2026-12-15T21:00:00Z', workOrder: { id: uuid(40), number: 12, status: 'in_progress', deleted: false } });
  serve([door, fan]);
  const { user } = renderRoutes(routes, '/requests');
  const list = await screen.findByRole('region', { name: 'Requests' });
  const row = await within(list).findByRole('link', { name: /Door sticks/ });
  for (const text of ['Lobby', 'Pending', '#5']) expect(row).toHaveTextContent(text);
  expect(within(list).getByRole('button', { name: 'Pending (1)' })).toHaveAttribute('aria-expanded', 'true');
  expect(within(list).queryByRole('button', { name: /Declined/ })).toBeNull();
  const details = screen.getByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('heading', { name: 'Door sticks' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'New Request' })).toBeNull();
  await user.click(within(list).getByRole('link', { name: /Fan noise/ }));
  expect(await within(details).findByRole('link', { name: '#12' })).toHaveAttribute('href', `/workorders/${uuid(40)}`);
  expect(within(details).getByText('In Progress')).toBeInTheDocument();
  expect(within(details).queryByRole('button', { name: 'Decline Request' })).toBeNull();
  expect(within(details).queryByRole('button', { name: 'Edit' })).toBeNull();
});

test('creating the work order starts from the request and approves it', async () => {
  const calls = serve([door], { 'POST /workorders': { id: uuid(41) } });
  const { user } = renderRoutes(routes, `/requests/${door.id}`);
  await user.click(await screen.findByRole('button', { name: 'Create Work Order' }));
  const form = await screen.findByRole('form', { name: 'New Work Order' });
  expect(within(form).getByLabelText('Title')).toHaveValue('Door sticks');
  expect(within(form).getByText(/For request/)).toHaveTextContent('For request #5 from Ana Asker. Creating this approves it.');
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
    requestId: door.id, title: 'Door sticks', description: 'Hard to open', priority: 'high', locationId: lobby.id, pictures: [picture.id],
  }));
});

test('a request someone else just decided says so, and nothing typed is lost', async () => {
  serve([door], { 'POST /workorders': () => new Fail(422, 'invalid', 'This request was already declined.') });
  const { user } = renderRoutes(routes, `/requests/${door.id}`);
  await user.click(await screen.findByRole('button', { name: 'Create Work Order' }));
  const form = await screen.findByRole('form', { name: 'New Work Order' });
  await user.type(within(form).getByLabelText('Title'), ' badly');
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('This request was already declined.')).toBeInTheDocument();
  expect(within(form).getByLabelText('Title')).toHaveValue('Door sticks badly');
  expect(within(form).getByRole('link', { name: '#5' })).toHaveAttribute('href', `/requests/${door.id}`);
});

test('declining asks for a reason', async () => {
  const declined = { ...door, status: 'declined', declineReason: 'Being replaced', decidedBy: me, decidedAt: '2026-12-15T21:00:00Z' };
  const calls = serve([door], { 'POST /requests/:id/decline': declined });
  const { user } = renderRoutes(routes, `/requests/${door.id}`);
  await user.click(await screen.findByRole('button', { name: 'Decline Request' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Decline' }));
  expect(await within(dialog).findByText('Say why, so that the person who asked knows.')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  await user.type(within(dialog).getByLabelText('Reason'), 'Being replaced');
  await user.click(within(dialog).getByRole('button', { name: 'Decline' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ reason: 'Being replaced' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('a request from a portal says which one', async () => {
  serve([{ ...door, createdBy: null, contact: 'visitor@example.com', portal: { id: uuid(60), name: 'Front desk', deleted: false } } as unknown as R]);
  renderRoutes(routes, `/requests/${door.id}`);
  expect((await screen.findByText('Front desk')).parentElement).toHaveTextContent('Sent through the Front desk portal.');
  expect(screen.getByRole('link', { name: 'visitor@example.com' })).toHaveAttribute('href', 'mailto:visitor@example.com');
});

test('a requester starts on their requests, asks for work, and sees how it went', async () => {
  const mine = request(7, 'Cold room', { createdBy: me });
  const no = request(6, 'Paint it gold', { createdBy: me, status: 'declined', declineReason: 'Too costly', decidedBy: ana, decidedAt: '2026-12-15T21:00:00Z' });
  const calls = serve([mine, no], {
    'GET /me': meAs('requester'),
    'GET /requests/choices/location': { items: [{ id: lobby.id, name: 'Lobby', within: 'North' }], total: 1 },
    'POST /requests': mine,
  });
  const { user } = renderRoutes(routes, '/');
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('heading', { name: 'Cold room' })).toBeInTheDocument();
  expect(within(details).queryByRole('button', { name: 'Create Work Order' })).toBeNull();
  expect(within(details).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Location' })).toBeNull();
  await user.click(screen.getByRole('link', { name: /Paint it gold/ }));
  expect(await within(details).findByText('Too costly')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'New Request' }));
  const form = await screen.findByRole('form', { name: 'New Request' });
  await user.type(within(form).getByLabelText('Title'), 'Broken lamp');
  await user.click(within(form).getByRole('button', { name: 'Location' }));
  const option = await screen.findByRole('option', { name: /Lobby/ });
  expect(option).toHaveTextContent('North');
  await user.click(option);
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ title: 'Broken lamp', locationId: lobby.id, priority: 'none' }));
});

test('a work order made for a request names who asked', async () => {
  const wo = {
    id: uuid(50), number: 50, title: 'Fix door', description: '', status: 'open', priority: 'none', workType: 'reactive', location: null, asset: null, assignees: [], teams: [], estimatedMinutes: null,
    dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, parent: null, subs: [], request: { id: door.id, number: 5, by: 'Ana Asker' }, overdue: false, unread: false,
    categories: [], vendors: [], parts: [], partsAvailable: null, pictures: [], files: [], createdBy: me, completedAt: null, completedBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1,
  };
  stubServer({
    'GET /workorders/todo': (c: Call) => ({ groups: [c.query.get('group') === 'all_open' ? { key: 'all_open', total: 1, items: [wo] } : { key: c.query.get('group'), total: 0, items: [] }] }),
    'GET /workorders/:id': wo, 'GET /workorders/:id/feed': { items: [], total: 0 }, 'POST /workorders/:id/read': { ok: true },
  });
  renderRoutes(routes, `/workorders/${wo.id}`);
  expect(await screen.findByText('Requested by Ana Asker')).toBeInTheDocument();
  const details = screen.getByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('link', { name: '#5' })).toHaveAttribute('href', `/requests/${door.id}`);
});
