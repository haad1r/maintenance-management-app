import { screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import type { Measure } from '../../src/shared/reports';
import { ROLE_PRESETS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { type Call, Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DATES = { from: '2026-10-27', to: '2026-12-15', step: 'week' };
/** Answers any report with the same number for each figure. */
const figures = (call: Call) => {
  const measures = call.query.get('measures')!.split(',') as Measure[];
  const values = (n: number) => Object.fromEntries(measures.map((m, i) => [m, n - i]));
  const time = call.query.get('by') === 'time';
  return {
    ...DATES,
    totals: values(4),
    points: time ? [{ start: '2026-10-26', values: values(3) }, { start: '2026-11-02', values: values(1) }] : null,
    rows: time ? null : [{ id: uuid(1), name: 'Grounds', members: 3, values: values(3) }, { id: uuid(2), name: 'Old team', deleted: true, members: 0, values: values(9) }, { id: null, name: 'None', values: values(1) }],
    ignored: [],
  };
};
const server = (more = {}) => stubServer({ 'GET /reports': figures, 'GET /locations': { items: [], total: 0 }, 'GET /saved-filters': { items: [], total: 0 }, ...more });
const asked = (calls: Call[], path = '/reports') => calls.filter((c) => c.path === path).map((c) => Object.fromEntries(c.query));

test('each built-in report shows its totals, its share and a chart, and leads to its details', async () => {
  server();
  renderRoutes(routes, '/reporting/workorders?range=last_7_days');
  const card = (await screen.findByRole('link', { name: 'Created vs. Completed' })).closest('section')!;
  expect(await within(card).findByRole('img', { name: 'Created vs. Completed, by week' })).toBeInTheDocument();
  expect(within(card).getByText('75.0%')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Costs' })).toBeInTheDocument();
  expect(within(card).getByRole('link')).toHaveAttribute('href', '/reporting/details?range=last_7_days&report=created_completed');
});

test('someone who may not see costs or requests has no such reports', async () => {
  const calls = server({ 'GET /me': meAs('full_user', ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view' && p !== 'request.view')) });
  renderRoutes(routes, '/reporting/workorders');
  await screen.findByRole('link', { name: 'Time Logged' });
  expect(screen.queryByRole('link', { name: 'Costs' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Work Requests' })).toBeNull();
  expect(JSON.stringify(asked(calls))).not.toMatch(/cost|req/);
});

test('the days are chosen by name or typed in, and stay in the address', async () => {
  const calls = server();
  const { user, router } = renderRoutes(routes, '/reporting/details');
  await user.click(await screen.findByRole('button', { name: 'Last 7 Weeks' }));
  await user.click(await screen.findByRole('button', { name: 'Last Month' }));
  await waitFor(() => expect(asked(calls).at(-1)!.range).toBe('{"preset":"last_month"}'));
  await user.click(screen.getByRole('button', { name: /^Date range/ }));
  const [from, to] = [await screen.findByLabelText('From'), screen.getByLabelText('To')];
  await user.clear(from);
  await user.type(from, '2026-03-05');
  await user.clear(to);
  await user.type(to, '2026-03-01');
  expect(screen.getByRole('button', { name: 'Show' })).toBeDisabled();
  await user.clear(from);
  await user.type(from, '2010-01-01');
  expect(screen.getByText('Choose up to ten years.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Show' })).toBeDisabled();
  await user.clear(from);
  await user.type(from, '2026-03-05');
  await user.clear(to);
  await user.type(to, '2026-03-09');
  await user.click(screen.getByRole('button', { name: 'Show' }));
  expect(router.state.location.search).toContain('range=2026-03-05%7E2026-03-09');
  expect(asked(calls).at(-1)!.range).toBe('{"from":"2026-03-05","to":"2026-03-09"}');
});

test('the details group a report, sort it, and link to the records that are still there', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/reporting/details');
  const table = await screen.findByRole('region', { name: 'Created vs. Completed by Team' });
  const names = () => within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0]!.textContent);
  expect(names()).toEqual(['Grounds', 'Old team (deleted)', 'None']);
  expect(within(table).getByRole('link', { name: 'Grounds' })).toHaveAttribute('href', `/teams/${uuid(1)}`);
  expect(within(table).queryByRole('link', { name: /Old team/ })).toBeNull();
  await user.click(within(table).getByRole('button', { name: 'Created' }));
  expect(names()).toEqual(['Old team (deleted)', 'Grounds', 'None']);
  await user.click(within(table).getByRole('button', { name: 'Created' }));
  expect(names()).toEqual(['None', 'Grounds', 'Old team (deleted)']);
  await user.click(screen.getByRole('radio', { name: 'Asset Type' }));
  expect(await screen.findByRole('region', { name: 'Created vs. Completed by Asset Type' })).toBeInTheDocument();
  expect(asked(calls).at(-1)).toMatchObject({ by: 'asset_type', measures: 'created,completed' });
  // Requests have no team.
  await user.click(screen.getByRole('combobox', { name: 'Report' }));
  await user.click(await screen.findByRole('option', { name: 'Work Requests' }));
  expect(await screen.findByRole('region', { name: 'Work Requests by Asset Type' })).toBeInTheDocument();
  expect(screen.queryByRole('radio', { name: 'Team' })).toBeNull();
});

test('what is shown is taken out as a spreadsheet, with formulas made harmless', async () => {
  let made: Blob | undefined;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => ((made = b), 'blob:x'), revokeObjectURL: () => {} }));
  server({ 'GET /reports': (c: Call) => ({ ...figures(c), ...(c.query.get('by') === 'time' ? {} : { rows: [{ id: uuid(1), name: '=HYPERLINK("x")', values: { created: 2, completed: null } }] }) }) });
  const { user } = renderRoutes(routes, '/reporting/details');
  await screen.findByRole('region', { name: 'Created vs. Completed by Team' });
  await user.click(screen.getByRole('button', { name: 'Export' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Spreadsheet (CSV)' }));
  const bytes = await new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(made!);
  });
  expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).split('\r\n').slice(0, 4)).toEqual(['\uFEFFCreated vs. Completed', 'Team,Created,Completed', `"'=HYPERLINK(""x"")",2,`, 'Total,4,3']);
});

const person = { id: 'u2', name: 'Pat Example', avatarUrl: null, active: true };
const event = (seq: number, n: number, more: object = {}) => ({ id: String(seq), seq, actor: person, guest: null, at: '2026-12-15T15:00:00Z', kind: 'change', verb: 'created', changes: {}, workOrder: { id: uuid(n), number: n, title: `Work ${n}`, dueDate: '2026-12-20', deleted: false }, ...more });

test('recent activity gathers what happened to the same work, and can leave out comments and small changes', async () => {
  const comment = { id: 'c1', body: 'All clean', mentions: [], files: [], editedAt: null, shared: false };
  const calls = server({ 'GET /reports/activity': { total: 4, items: [
    event(4, 8, { verb: 'status_changed', changes: { status: { from: 'open', to: 'done' } } }),
    event(3, 8, { kind: 'comment', comment }),
    event(2, 9, { verb: 'deleted', workOrder: { id: uuid(9), number: 9, title: 'Work 9', dueDate: null, deleted: true } }),
    event(1, 8),
  ] } });
  const { user } = renderRoutes(routes, '/reporting/activity');
  const [first, ...others] = await screen.findAllByRole('region', { name: '#8 - Work 8 - Due 12/20/2026' });
  expect(within(first!).getByText('Completed the work order.')).toBeInTheDocument();
  expect(within(first!).getByText('All clean')).toBeInTheDocument();
  expect(within(first!).queryByRole('button')).toBeNull();
  expect(others).toHaveLength(1);
  expect(within(screen.getByRole('region', { name: '#9 - Work 9' })).queryByRole('link')).toBeNull();
  await user.click(screen.getByRole('switch', { name: 'Show Comments' }));
  await user.click(screen.getByRole('switch', { name: 'Show All Updates' }));
  await waitFor(() => expect(asked(calls, '/reports/activity').at(-1)).toMatchObject({ comments: 'no', updates: 'no' }));
});

test('asset health shows how things are, what fails most and why', async () => {
  const row = (n: number, name: string, unplanned: number, more = {}) => ({ id: uuid(n), name, status: { status: 'online', downtimeType: null, reason: null }, criticality: 'critical', location: null, types: ['Pump'], availability: 90, planned: 2, unplanned, failures: 1, labourCents: 2500, partsCents: 0, ...more });
  const body = {
    ...DATES, at: '2026-12-15T15:00:00Z', now: { online: 5, unplanned: 1, planned: 0, untracked: 2 }, last30Days: 97.25,
    totals: { availability: 92.4, planned: 4, unplanned: 13, failures: 2, mtbf: 120, mttr: null },
    points: [{ start: '2026-10-26', availability: null, planned: 0, unplanned: 0 }, { start: '2026-11-02', availability: 92.4, planned: 4, unplanned: 13 }],
    assets: [row(1, 'Boiler', 12), row(2, 'Fan', 1)], reasons: [{ reason: 'Leak', hours: 12, failures: 1 }, { reason: null, hours: 1, failures: 1 }],
  };
  const calls = server({ 'GET /reports/health': body });
  renderRoutes(routes, '/reporting/asset-health');
  const status = await screen.findByRole('region', { name: 'Current Status' });
  expect(status).toHaveTextContent('Asset Availability (Last 30 Days)97.3%Online5Offline (Unplanned)1Offline (Planned)0');
  const table = screen.getByRole('region', { name: 'Most Problematic Assets' });
  expect(within(table).getByRole('link', { name: 'Boiler' })).toHaveAttribute('href', `/assets/${uuid(1)}`);
  expect(within(table).getAllByText('$25.00')).toHaveLength(2);
  expect(screen.getByRole('list', { name: 'Unplanned Downtime Reasons' })).toHaveTextContent('No reason given');
  expect(screen.getByText('Mean Time to Repair').parentElement).toHaveTextContent('—');
  expect(asked(calls, '/reports/health')[0]!.range).toBe('{"preset":"last_7_weeks"}');
});

const SHEET = { from: '2026-12-01', to: '2026-12-31', columns: [{ key: 'number', label: 'ID' }, { key: 'due', label: 'Due Date' }, { key: 'total', label: 'Total Cost', cost: true }], rows: [[7, '2026-12-20 09:30', 12.5]], total: 45 };
const settingsIn = (calls: Call[]) => asked(calls, '/exports/rows').map((q) => JSON.parse(q.settings!));

test('an export is chosen, looked at first and then downloaded', async () => {
  const calls = server({ 'GET /exports/rows': SHEET, 'GET /exports/schedules': { items: [], total: 0 } });
  const create = vi.fn((_: Blob) => 'blob:x');
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const { user, router } = renderRoutes(routes, '/reporting/exports');
  const card = await screen.findByRole('region', { name: 'Export Work Order List' });
  await user.click(within(card).getByRole('checkbox', { name: 'Due' }));
  await user.click(within(card).getByRole('button', { name: 'Columns' }));
  await user.click(within(card).getByRole('checkbox', { name: 'Description' }));
  await user.click(within(card).getByRole('button', { name: 'Preview' }));
  const dialog = await screen.findByRole('dialog', { name: 'Preview: Work Order List' });
  expect(await within(dialog).findByText('The first 20 of 45 rows')).toBeInTheDocument();
  expect(within(dialog).getByRole('cell', { name: '12/20/2026, 9:30 AM' })).toBeInTheDocument();
  expect(within(dialog).getByRole('cell', { name: '$12.50' })).toBeInTheDocument();
  expect(settingsIn(calls)[0]).toMatchObject({ kind: 'workorders', range: { preset: 'this_month' }, include: ['created', 'completed'], procedure: 'summary' });
  expect(settingsIn(calls)[0].columns).not.toContain('description');
  await user.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!);
  await user.click(within(card).getByRole('button', { name: 'Export' }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(asked(calls, '/exports/rows').at(-1)!.limit).toBe('20000');
  await user.click(screen.getByRole('button', { name: 'Parts' }));
  expect(router.state.location.search).toBe('?kind=parts');
  expect(screen.queryByText('Date Range')).toBeNull();
});

test('the link from an email opens the export as it was chosen, also for paper', async () => {
  const calls = server({ 'GET /exports/rows': SHEET, 'GET /exports/schedules': { items: [], total: 0 } });
  const { user, router } = renderRoutes(routes, '/reporting/exports?kind=workorders&range=last_month&columns=title,number,nonsense');
  const card = await screen.findByRole('region', { name: 'Export Work Order List' });
  await user.click(within(card).getByRole('radio', { name: 'Print or PDF' }));
  await user.click(within(card).getByRole('button', { name: 'Export' }));
  expect(await screen.findByRole('heading', { name: 'Work Order List' })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/reporting/exports/print');
  expect(await screen.findByRole('cell', { name: '7' })).toBeInTheDocument();
  expect(settingsIn(calls).at(-1)).toMatchObject({ range: { preset: 'last_month' }, columns: ['number', 'title'] });
});

test('only lists this person may see are offered', async () => {
  server({ 'GET /me': meAs('full_user', ['asset.view', 'part.view']), 'GET /exports/schedules': { items: [], total: 0 } });
  renderRoutes(routes, '/reporting/exports?kind=workorders');
  const kinds = within(await screen.findByRole('navigation', { name: 'What to export' })).getAllByRole('button').map((b) => b.textContent);
  expect(kinds).toEqual(['Assets', 'Asset Status', 'Parts', 'Part Transactions']);
});

test('an export can be sent on a schedule, paused and deleted', async () => {
  const schedule = { id: uuid(50), name: 'Monthly work', settings: { kind: 'workorders', range: { preset: 'last_month' }, include: ['created', 'due', 'completed'], procedure: 'summary', columns: null, filter: [] }, every: 'month', weekday: null, monthDay: 31, time: '08:00', recipients: [person], active: true, nextAt: '2026-12-31T13:00:00Z', lastSentAt: null, createdBy: person, unreached: [], ownerMayGet: true };
  const stopped = { ...schedule, id: uuid(51), name: 'Old work', active: false, unreached: [person.id], ownerMayGet: false };
  const me = meAs('administrator');
  const calls = server({ 'GET /me': { ...me, user: { ...me.user, id: uuid(1) } }, 'GET /exports/schedules': { items: [schedule, stopped], total: 2 }, 'POST /exports/schedules': schedule, [`PATCH /exports/schedules/${uuid(50)}`]: schedule, [`DELETE /exports/schedules/${uuid(50)}`]: {} });
  const { user } = renderRoutes(routes, '/reporting/exports?range=2026-12-01~2026-12-05');
  const list = await screen.findByRole('region', { name: 'Scheduled Exports' });
  expect(list).toHaveTextContent('On the last day of every month at 8:00 AM, to Pat Example. Made by Pat Example');
  expect(list).toHaveTextContent('Stopped, because Pat Example may no longer see this list. Switch it on to take it over.');
  expect(list).toHaveTextContent('No email goes to Pat Example, who may not see this list.');
  await user.click(within(list).getByRole('switch', { name: 'Send Monthly work' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ active: false, name: 'Monthly work', monthDay: 31 }));
  await user.click(screen.getByRole('button', { name: 'Schedule' }));
  const dialog = await screen.findByRole('dialog', { name: 'Schedule This Export' });
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText(/Choose one of the date presets/)).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: 'Date Presets' }));
  await user.click(await screen.findByRole('button', { name: 'Last 7 Days' }));
  await user.click(screen.getByRole('button', { name: 'Schedule' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ name: 'Work Order List', every: 'week', weekday: 1, time: '08:00', settings: { range: { preset: 'last_7_days' } } }));
  await user.click(screen.getByRole('button', { name: 'Actions for Monthly work' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
});

const CARD = { title: 'Work', measures: ['created', 'completed'], by: 'time', show: 'line', range: { preset: 'last_7_weeks' }, filter: [] };
const board = (more: object = {}) => ({ id: uuid(60), title: 'Mornings', shared: true, createdBy: person, createdAt: '2026-12-01T15:00:00Z', lastViewedAt: null, version: 3, mayEdit: true, mayDelete: true, cards: [{ ...CARD, id: uuid(61) }, { ...CARD, id: uuid(62), title: 'Teams', by: 'team', show: 'bar' }], ...more });
const one = `/dashboards/${uuid(60)}`;

test('dashboards are listed, found by name and sorted', async () => {
  server({ 'GET /dashboards': { items: [board(), board({ id: uuid(63), title: 'Evenings', mayEdit: false, mayDelete: false })], total: 2 } });
  const { user } = renderRoutes(routes, '/reporting/dashboards');
  const names = () => screen.getAllByRole('link', { name: /^(Mornings|Evenings)$/ }).map((l) => l.textContent);
  await screen.findByRole('link', { name: 'Mornings' });
  expect(names()).toEqual(['Mornings', 'Evenings']);
  await user.click(screen.getByRole('button', { name: 'Title' }));
  expect(names()).toEqual(['Evenings', 'Mornings']);
  expect(screen.queryByRole('button', { name: 'Actions for Evenings' })).toBeNull();
  await user.type(screen.getByRole('searchbox', { name: 'Search Dashboards' }), 'morn');
  expect(names()).toEqual(['Mornings']);
});

test('a dashboard shows its reports, with other dates for all of them, and lets them be moved', async () => {
  const calls = server({ [`GET ${one}`]: board(), [`PATCH ${one}`]: board({ version: 4 }) });
  const { user } = renderRoutes(routes, `/reporting/dashboards/${uuid(60)}`);
  expect(await screen.findByRole('img', { name: 'Work, by week' })).toBeInTheDocument();
  expect(await screen.findByRole('list', { name: 'Teams' })).toHaveTextContent('Grounds');
  await user.click(screen.getByRole('button', { name: 'Choose Dates for All' }));
  await user.click(screen.getByRole('button', { name: 'Last 7 Weeks' }));
  await user.click(await screen.findByRole('button', { name: 'This Year' }));
  await waitFor(() => expect(asked(calls).filter((q) => q.range === '{"preset":"this_year"}')).toHaveLength(2));
  await user.click(screen.getByRole('button', { name: 'Actions for Teams' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Move Up' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ version: 3, cards: [{ id: uuid(62) }, { id: uuid(61), range: { preset: 'last_7_weeks' } }] }));
});

test('someone else’s dashboard can only be looked at', async () => {
  server({ [`GET ${one}`]: board({ mayEdit: false, mayDelete: false }) });
  renderRoutes(routes, `/reporting/dashboards/${uuid(60)}`);
  expect(await screen.findByText('Made by Pat Example')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
});

test('a report is put together while it shows, and goes on a new dashboard', async () => {
  const calls = server({ 'GET /dashboards': { items: [], total: 0 }, 'POST /dashboards': board(), [`GET ${one}`]: board() });
  const { user, router } = renderRoutes(routes, '/reporting/build');
  const choices = await screen.findByRole('region', { name: 'Choices' });
  const costs = within(within(choices).getByRole('group', { name: 'Costs' }));
  expect(costs.getByRole('checkbox', { name: 'Total Cost' })).toBeDisabled();
  for (const name of ['Created', 'Completed']) await user.click(within(choices).getByRole('checkbox', { name }));
  expect(screen.getByRole('button', { name: 'Add to Dashboard' })).toBeDisabled();
  await user.click(costs.getByRole('checkbox', { name: 'Total Cost' }));
  await user.click(screen.getByRole('radio', { name: 'Numbers' }));
  await waitFor(() => expect(asked(calls).at(-1)).toMatchObject({ measures: 'total_cost', by: 'time' }));
  await user.click(screen.getByRole('button', { name: 'Add to Dashboard' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add to Dashboard' });
  await user.click(within(dialog).getByRole('button', { name: 'Add' }));
  expect(await within(dialog).findByText('Enter a title.')).toBeInTheDocument();
  await user.type(within(dialog).getByRole('textbox', { name: 'Name of the new dashboard' }), 'Money');
  await user.click(within(dialog).getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ title: 'Money', shared: false, cards: [{ title: 'Total Cost', measures: ['total_cost'], by: 'time', show: 'number' }] }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/reporting/dashboards/${uuid(60)}`));
});

test('a report on a dashboard is changed in the builder', async () => {
  const calls = server({ 'GET /dashboards': { items: [board()], total: 1 }, [`GET ${one}`]: board(), [`PATCH ${one}`]: board() });
  const { user } = renderRoutes(routes, `/reporting/dashboards/${uuid(60)}`);
  await user.click(await screen.findByRole('button', { name: 'Actions for Teams' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
  const title = await screen.findByRole('textbox', { name: 'Title' });
  expect(title).toHaveValue('Teams');
  await user.type(title, '!');
  await user.click(screen.getByRole('radio', { name: 'Table' }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ version: 3, cards: [{ id: uuid(61), title: 'Work' }, { id: uuid(62), title: 'Teams!', by: 'team', show: 'table' }] }));
});

test('a dashboard is exported once everything is there, and says what could not be shown', async () => {
  let free = () => {};
  const wait = new Promise<void>((r) => (free = r));
  server({
    [`GET ${one}`]: board(),
    'GET /reports': async (call: Call) => {
      if (call.query.get('by') === 'time') return figures(call);
      await wait;
      return new Fail(403, 'forbidden', 'You may not see this.');
    },
  });
  const files: Blob[] = [];
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => (files.push(b), 'blob:x'), revokeObjectURL: () => {} }));
  const { user } = renderRoutes(routes, `/reporting/dashboards/${uuid(60)}`);
  await screen.findByRole('img', { name: 'Work, by week' });
  expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  free();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Export' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Spreadsheet (CSV)' }));
  const text = await files[0]!.text();
  expect(text).toContain('Work\r\n');
  expect(text).toContain('Teams\r\nThis report could not be shown: You may not see this.');
});

test('saving a report that was removed from its dashboard meanwhile says so', async () => {
  const calls = server({ [`GET ${one}`]: board({ cards: [] }), 'GET /dashboards': { items: [], total: 0 } });
  const { user, router } = renderRoutes(routes, `/reporting/build?measures=created&dashboard=${uuid(60)}&card=${uuid(61)}`);
  await user.click(await screen.findByRole('button', { name: 'Save' }));
  expect(await screen.findByText(/was removed from the dashboard/)).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  expect(router.state.location.pathname).toBe('/reporting/build');
});
