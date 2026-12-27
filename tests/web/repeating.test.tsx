import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { changeSentences } from '../../src/web/pages/workorders/sentences';
import { type Call, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pat = { id: uuid(90), name: 'Pat Example', avatarUrl: null, active: true };
const order = (n: number, title: string, more = {}) => ({
  id: uuid(n), number: n, title, description: '', status: 'open', priority: 'none', workType: 'reactive', location: null, asset: null, assignees: [], teams: [], estimatedMinutes: null,
  dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, parent: null, subs: [], request: null, overdue: false, unread: false, categories: [], vendors: [], parts: [], partsAvailable: null, pictures: [], files: [],
  createdBy: pat, completedAt: null, completedBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1, ...more,
});
const ref = (o: ReturnType<typeof order>, more = {}) => ({ id: o.id, number: o.number, title: o.title, status: o.status, ...more });

function serve(orders: ReturnType<typeof order>[], more: Record<string, unknown> = {}) {
  return stubServer({
    'GET /workorders/todo': (c: Call) => {
      const key = c.query.get('group')!;
      const items = key === 'all_open' ? orders : [];
      return { groups: [{ key, total: items.length, items }] };
    },
    'GET /workorders/:id': (c: Call) => orders.find((o) => o.id === c.path.split('/')[2]),
    'GET /workorders/:id/feed': { items: [], total: 0 },
    'POST /workorders/:id/read': { ok: true },
    ...more,
  });
}
const pick = async (user: ReturnType<typeof renderRoutes>['user'], label: string, option: string) => {
  await user.click(await screen.findByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
};

test('a pattern is chosen from the due date and adjusted', async () => {
  const calls = serve([], { 'POST /workorders': order(5, 'Check gauge') });
  const { user } = renderRoutes(routes, '/workorders/create');
  const form = await screen.findByRole('form', { name: 'New Work Order' });
  expect(within(form).getByRole('combobox', { name: 'Recurrence' })).toBeDisabled();
  expect(within(form).getByText('Choose a due date to make this repeat.')).toBeInTheDocument();
  await user.type(within(form).getByLabelText('Title'), 'Check gauge');
  fireEvent.change(within(form).getByLabelText('Due Date'), { target: { value: '2026-12-15' } });
  await user.click(within(form).getByRole('combobox', { name: 'Recurrence' }));
  expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Does not repeat', 'Daily', 'Weekly', 'Monthly by date', 'Monthly by weekday', 'Yearly']);
  await user.click(screen.getByRole('option', { name: 'Weekly' }));
  expect(within(form).getByRole('checkbox', { name: 'Tuesday' })).toBeChecked();
  await user.click(within(form).getByRole('checkbox', { name: 'Friday' }));
  const every = within(form).getByRole('spinbutton', { name: 'Repeat every' });
  await user.clear(every);
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  expect(await within(form).findByText('Enter 1 or more.')).toBeInTheDocument();
  await user.type(every, '2');
  expect(within(form).getByText(/Every 2 weeks on Tuesday and Friday/)).toBeInTheDocument();
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/workorders')?.body).toMatchObject({ dueDate: '2026-12-15', recurrence: { kind: 'weekly', every: 2, weekdays: [2, 5] }, workType: 'reactive' }));
});

test('moving the due date moves only this one, unless asked, and removing it ends the repeats', async () => {
  const wo = order(7, 'Monthly check', { dueDate: '2026-12-15', recurrence: { kind: 'monthly_date', every: 1, day: 15 } });
  const calls = serve([wo], { 'PATCH /workorders/:id': wo });
  const { user } = renderRoutes(routes, `/workorders/${wo.id}/edit`);
  const form = await screen.findByRole('form', { name: 'Edit Work Order' });
  fireEvent.change(within(form).getByLabelText('Due Date'), { target: { value: '2026-12-22' } });
  expect(within(form).getByText(/Every month on the 15th/)).toBeInTheDocument();
  await user.click(within(form).getByRole('button', { name: 'Move Later Dates Too' }));
  expect(within(form).getByText(/Every month on the 22nd/)).toBeInTheDocument();
  expect(within(form).queryByRole('button', { name: 'Move Later Dates Too' })).toBeNull();
  fireEvent.change(within(form).getByLabelText('Due Date'), { target: { value: '' } });
  expect(within(form).getByRole('combobox', { name: 'Recurrence' })).toHaveTextContent('Does not repeat');
  await user.click(within(form).getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ dueDate: null, recurrence: null }));
});

test('repeating work is marked in lists, described in its details, and leads to the next one', async () => {
  const next = order(9, 'Next one');
  const wo = order(8, 'Weekly check', { status: 'done', dueDate: '2026-12-15', recurrence: { kind: 'weekly', every: 1, weekdays: [2] }, next: { id: next.id, number: 9 } });
  serve([wo, next]);
  renderRoutes(routes, `/workorders/${wo.id}`);
  const list = await screen.findByRole('region', { name: 'Work Orders' });
  expect(await within(list).findByRole('link', { name: /^Repeats\s*Weekly check/ })).toBeInTheDocument();
  expect(within(list).getByRole('link', { name: /^Next one/ })).toBeInTheDocument();
  const details = screen.getByRole('region', { name: 'Details' });
  expect(await within(details).findByText('Every week on Tuesday')).toBeInTheDocument();
  expect(within(details).getByRole('link', { name: '#9' })).toHaveAttribute('href', `/workorders/${next.id}`);
});

test('finishing work says what else happened', async () => {
  const sub = order(11, 'Sub');
  const wo = order(10, 'Main', { dueDate: '2026-12-15', recurrence: { kind: 'daily', every: 1 }, subs: [ref(sub)] });
  serve([wo], { 'POST /workorders/:id/status': { ...wo, status: 'done', next: { id: uuid(12), number: 12 }, subs: [ref(sub, { status: 'done' })] } });
  const { user } = renderRoutes(routes, `/workorders/${wo.id}`);
  const details = await screen.findByRole('region', { name: 'Details' });
  await user.click(await within(details).findByRole('radio', { name: 'Done' }));
  expect(await screen.findByText('1 sub-work order was marked Done too. #12 is next.')).toBeInTheDocument();
});

test('deleting repeating work with subs warns about both', async () => {
  const wo = order(13, 'Main', { dueDate: '2026-12-15', recurrence: { kind: 'daily', every: 1 }, subs: [ref(order(14, 'Sub'))] });
  serve([wo]);
  const { user } = renderRoutes(routes, `/workorders/${wo.id}`);
  const details = await screen.findByRole('region', { name: 'Details' });
  await user.click(await within(details).findByRole('button', { name: /actions|More/i }));
  await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('its 1 sub-work order');
  expect(dialog).toHaveTextContent('It will stop repeating.');
});

test('subs are listed on the parent, can be finished there, and are added already filled in', async () => {
  const team = { id: uuid(80), name: 'Facilities', colour: 'green' };
  const sub = order(21, 'Buy paint');
  const main = order(20, 'Repaint hall', { priority: 'high', workType: 'preventive', dueDate: '2026-12-20', assignees: [pat], teams: [team], recurrence: { kind: 'yearly', every: 1, month: 12, day: 20 }, subs: [ref(sub), ref(order(22, 'Old', { status: 'done' }))] });
  const calls = serve([main], { 'POST /workorders/:id/status': { ...sub, status: 'done', parent: ref(main) }, 'POST /workorders': order(23, 'Cover floor', { parent: ref(main) }) });
  const { user } = renderRoutes(routes, `/workorders/${main.id}`);
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('heading', { name: 'Sub-Work Orders (1 of 2 done)' })).toBeInTheDocument();
  expect(within(details).getByRole('link', { name: /Buy paint/ })).toHaveAttribute('href', `/workorders/${sub.id}`);
  await user.click(within(details).getByRole('button', { name: 'Status of Buy paint: Open' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Done' }));
  await waitFor(() => expect(calls.some((c) => c.path === `/workorders/${sub.id}/status` && c.body.status === 'done')).toBe(true));
  await user.click(within(details).getByRole('link', { name: 'Add Sub-Work Order' }));
  const form = await screen.findByRole('form', { name: 'New Sub-Work Order' });
  expect(within(form).getByText(/#20 Repaint hall/)).toBeInTheDocument();
  expect(within(form).queryByRole('combobox', { name: 'Recurrence' })).toBeNull();
  await user.type(within(form).getByLabelText('Title'), 'Cover floor');
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/workorders')?.body).toMatchObject({
    title: 'Cover floor', parentId: main.id, priority: 'high', workType: 'preventive', dueDate: '2026-12-20', assigneeIds: [pat.id], teamIds: [team.id], recurrence: null,
  }));
});

test('a sub leads back to its parent and cannot have its own', async () => {
  const main = order(30, 'Repaint hall');
  const sub = order(31, 'Buy paint', { parent: ref(main) });
  serve([sub, main]);
  renderRoutes(routes, `/workorders/${sub.id}`);
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('link', { name: '#30 Repaint hall' })).toHaveAttribute('href', `/workorders/${main.id}`);
  expect(within(details).queryByRole('link', { name: 'Add Sub-Work Order' })).toBeNull();
});

test('nobody is offered what they may not do', async () => {
  const main = order(32, 'Main', { subs: [ref(order(33, 'Sub'))] });
  serve([main], { 'GET /me': meAs('full_user', ['workorder.view']) });
  renderRoutes(routes, `/workorders/${main.id}`);
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('link', { name: /Sub/ })).toBeInTheDocument();
  expect(within(details).queryByRole('link', { name: 'Add Sub-Work Order' })).toBeNull();
  expect(within(details).queryByRole('button', { name: /Status of Sub/ })).toBeNull();
});

test('future repeats are locked in the calendar and open the current one', async () => {
  const wo = order(40, 'Weekly check', { dueDate: '2026-12-15', recurrence: { kind: 'weekly', every: 1, weekdays: [2] } });
  const calls = serve([wo], { 'GET /workorders/calendar': { items: [wo], total: 1, future: [{ id: wo.id, number: 40, title: 'Weekly check', priority: 'none', dueDate: '2026-12-22', dueTime: null }] }, 'PATCH /workorders/:id': wo });
  renderRoutes(routes, '/workorders?view=calendar&on=2026-12-15');
  const later = await screen.findByRole('gridcell', { name: /^12\/22\/2026/ });
  const entry = await within(later).findByRole('link', { name: /^Future repeat\s*Weekly check/ });
  expect(entry).toHaveAttribute('href', expect.stringContaining(`/workorders/${wo.id}`));
  expect(entry).toHaveAttribute('draggable', 'false');
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

test('the history names patterns and where a repeat came from', () => {
  const say = (verb: string, changes: object) => changeSentences({ verb, changes: changes as never }, { day: (d) => d, time: (x) => x });
  expect(say('repeated', { previous: { from: null, to: 12 } })).toEqual(['finished #12, so this one was created']);
  expect(say('updated', { recurrence: { from: null, to: { kind: 'daily', every: 1 } } })).toEqual(['set the recurrence to every day']);
  expect(say('updated', { recurrence: { from: { kind: 'daily', every: 1 }, to: null } })).toEqual(['removed the recurrence']);
});
