import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { monthDays, periodTitle, shift, weekDays } from '../../src/web/pages/workorders/days';
import { type Call, Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const someone = { id: 'u2', name: 'Pat Example', avatarUrl: null, active: true };
const order = (n: number, title: string, more = {}) => ({
  id: uuid(n), number: n, title, description: '', status: 'open', priority: 'none', workType: 'reactive', location: null, asset: null, assignees: [], teams: [], estimatedMinutes: null,
  dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, parent: null, subs: [], request: null, overdue: false, unread: false, categories: [], vendors: [], parts: [], partsAvailable: null, pictures: [], files: [],
  createdBy: someone, completedAt: null, completedBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 3, ...more,
});

const zone = process.env.TZ;
afterEach(() => {
  process.env.TZ = zone;
});

describe.each(['America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/London'])('in a browser set to %s', (tz) => {
  test('months start on a Monday and cover whole weeks', () => {
    process.env.TZ = tz;
    const december = monthDays('2026-12-15');
    expect(december[0]).toBe('2026-11-30');
    expect(december.at(-1)).toBe('2027-01-03');
    expect(december).toHaveLength(35);
    expect(monthDays('2027-02-10')).toHaveLength(28);
    expect(monthDays('2026-08-01')).toHaveLength(42);
    // Clocks change in these months.
    for (const month of ['2026-03-10', '2026-10-10', '2026-11-10']) expect(new Set(monthDays(month)).size).toBe(monthDays(month).length);
  });
  test('weeks and moving between periods', () => {
    process.env.TZ = tz;
    expect(weekDays('2026-12-20')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(shift('2026-01-31', 'month', 1)).toBe('2026-02-01');
    expect(shift('2026-12-15', 'month', 1)).toBe('2027-01-01');
    expect(shift('2026-12-31', 'week', 1)).toBe('2027-01-07');
    expect(periodTitle('2026-12-15', 'month')).toBe('December 2026');
    expect(periodTitle('2026-12-15', 'week')).toBe('December 14 – 20, 2026');
    expect(periodTitle('2026-12-31', 'week')).toBe('December 28, 2026 – January 3, 2027');
  });
});

const PAGE = '/workorders?view=calendar&on=2026-12-15';
const day = (name: string) => screen.findByRole('gridcell', { name: new RegExp(`^${name}`) });

function drag(item: HTMLElement, to: HTMLElement) {
  const data = new Map<string, string>();
  const dataTransfer = { setData: (k: string, v: string) => void data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(item, { dataTransfer });
  fireEvent.dragOver(to, { dataTransfer });
  fireEvent.drop(to, { dataTransfer });
}

test('work sits on its due date, or its start date when it has none', async () => {
  process.env.TZ = 'Pacific/Pago_Pago';
  const calls = stubServer({
    'GET /workorders/calendar': { items: [order(1, 'Last day', { dueDate: '2026-12-31', startDate: '2026-12-02' }), order(2, 'Starts only', { startDate: '2026-12-04' })], total: 2 },
  });
  renderRoutes(routes, PAGE);
  expect(await within(await day('12/31/2026')).findByRole('link', { name: /Last day/ })).toBeInTheDocument();
  expect(within(await day('12/04/2026')).getByRole('link', { name: /Starts only/ })).toBeInTheDocument();
  expect(within(await day('12/02/2026')).queryByRole('link')).toBeNull();
  const { query } = calls.find((c) => c.path === '/workorders/calendar')!;
  expect([query.get('from'), query.get('to')]).toEqual(['2026-11-30', '2027-01-03']);
});

test('moving between periods and to a week', async () => {
  const calls = stubServer({ 'GET /workorders/calendar': { items: [], total: 0 } });
  const { user } = renderRoutes(routes, PAGE);
  await user.click(await screen.findByRole('button', { name: 'Next month' }));
  expect(await screen.findByRole('heading', { name: 'January 2027' })).toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: 'Week' }));
  expect(await screen.findByRole('heading', { name: 'December 28, 2026 – January 3, 2027' })).toBeInTheDocument();
  expect(screen.getAllByRole('gridcell')).toHaveLength(7);
  await waitFor(() => expect(calls.at(-1)!.query.get('from')).toBe('2026-12-28'));
});

test('a full day shows how many more there are, and opens them', async () => {
  const items = [1, 2, 3, 4, 5].map((n) => order(n, `Job ${n}`, { dueDate: '2026-12-10' }));
  stubServer({ 'GET /workorders/calendar': { items, total: 5 } });
  const { user } = renderRoutes(routes, PAGE);
  const cell = await day('12/10/2026');
  await user.click(await within(cell).findByRole('button', { name: '3 more' }));
  expect(await within(await screen.findByRole('dialog')).findAllByRole('link')).toHaveLength(5);
});

test('dragging work to another day moves its due date and nothing else', async () => {
  let saved = order(1, 'Move me', { dueDate: '2026-12-10', dueTime: '15:30' });
  const calls = stubServer({
    'GET /workorders/calendar': () => ({ items: [saved], total: 1 }),
    'PATCH /workorders/:id': (c: Call) => (saved = { ...saved, ...c.body, version: 4 }),
  });
  renderRoutes(routes, PAGE);
  drag(await screen.findByRole('link', { name: /Move me/ }), await day('12/18/2026'));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ dueDate: '2026-12-18', version: 3 }));
  expect(await within(await day('12/18/2026')).findByRole('link', { name: /Move me/ })).toBeInTheDocument();
});

test('work goes back when the move could not be saved', async () => {
  stubServer({
    'GET /workorders/calendar': { items: [order(1, 'Move me', { dueDate: '2026-12-10' })], total: 1 },
    'PATCH /workorders/:id': () => new Fail(422, 'invalid', 'Please check the highlighted fields.', { startDate: 'The start must be before the due date.' }),
  });
  renderRoutes(routes, PAGE);
  drag(await screen.findByRole('link', { name: /Move me/ }), await day('12/01/2026'));
  expect(await screen.findByText('The start must be before the due date.')).toBeInTheDocument();
  expect(await within(await day('12/10/2026')).findByRole('link', { name: /Move me/ })).toBeInTheDocument();
});

test('people who may not edit cannot drag', async () => {
  const calls = stubServer({ 'GET /me': meAs('full_user', ['workorder.view', 'workorder.edit_own']), 'GET /workorders/calendar': { items: [order(1, 'Not mine', { dueDate: '2026-12-10' })], total: 1 } });
  renderRoutes(routes, PAGE);
  const item = await screen.findByRole('link', { name: /Not mine/ });
  expect(item).toHaveAttribute('draggable', 'false');
  drag(item, await day('12/18/2026'));
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

const three = [1, 2, 3].map((n) => order(n, `Job ${n}`));
const ids = three.map((w) => w.id);

test('several work orders change together, and any that could not are explained', async () => {
  const calls = stubServer({
    'GET /workorders': { items: three, total: 3 },
    'POST /workorders/bulk': { results: [{ id: ids[0], ok: true }, { id: ids[1], ok: true }, { id: ids[2], ok: false, message: 'This is no longer available.' }] },
  });
  const { user } = renderRoutes(routes, '/workorders?view=table');
  await user.click(await screen.findByRole('checkbox', { name: 'Select all work orders on this page' }));
  const bar = screen.getByRole('region', { name: 'Selected work orders' });
  expect(bar).toHaveTextContent('3 selected');
  await user.click(within(bar).getByRole('button', { name: 'Change Status' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Done' }));
  await waitFor(() => expect(calls.find((c) => c.path === '/workorders/bulk')?.body).toEqual({ ids, change: { status: 'done' } }));
  expect(await screen.findByText('2 work orders updated. 1 could not be changed: This is no longer available.')).toBeInTheDocument();
  // What failed stays selected, to try again.
  expect(bar).toHaveTextContent('1 selected');
});

test('deleting several asks first, and a new filter clears the selection', async () => {
  const calls = stubServer({ 'GET /workorders': { items: three, total: 3 }, 'POST /workorders/bulk': { results: ids.map((id) => ({ id, ok: true })) } });
  const { user } = renderRoutes(routes, '/workorders?view=table');
  await user.click(await screen.findByRole('checkbox', { name: 'Select Job 1' }));
  await user.type(screen.getByRole('searchbox', { name: 'Search Work Orders' }), 'job');
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Selected work orders' })).toBeNull());
  await user.click(await screen.findByRole('checkbox', { name: 'Select Job 2' }));
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  expect(calls.some((c) => c.path === '/workorders/bulk')).toBe(false);
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(calls.find((c) => c.path === '/workorders/bulk')?.body).toEqual({ ids: [ids[1]], delete: true }));
});

test('filters carry over between views, and the view is remembered', async () => {
  const filter = JSON.stringify([{ field: 'priority', op: 'in', values: ['high'] }]);
  const calls = stubServer({ 'GET /workorders': { items: three, total: 3 }, 'GET /workorders/calendar': { items: [], total: 0 } });
  const { user, unmount } = renderRoutes(routes, `/workorders?view=table&filter=${encodeURIComponent(filter)}`);
  await screen.findByRole('table');
  await user.click(screen.getByRole('button', { name: 'Table View' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Calendar View' }));
  await screen.findAllByRole('gridcell');
  await waitFor(() => expect(calls.find((c) => c.path === '/workorders/calendar')?.query.get('filter')).toBe(filter));
  unmount();
  renderRoutes(routes, '/workorders');
  expect(await screen.findByRole('button', { name: 'Calendar View' })).toBeInTheDocument();
});
