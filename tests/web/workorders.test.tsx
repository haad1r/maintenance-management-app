import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { changeSentences } from '../../src/web/pages/workorders/sentences';
import { durationText, parseDuration } from '../../src/web/pages/workorders/duration';
import { type Call, Fail, meAs, renderRoutes, sendLive, stubServer } from '../helpers/web';

const me = { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true };
const PAT = '7b0c2f6e-3a51-4c8e-9d27-5f1e8a6b4c02';
const TEAM = '2d9e4a1b-6c73-4f05-8b1a-9e3c7d5f0a14';
const pat = { id: PAT, name: 'Pat Example', avatarUrl: null, active: true };
const order = (id: string, number: number, title: string, more = {}) => ({
  id, number, title, description: '', status: 'open', priority: 'none', workType: 'reactive', location: null, asset: null, assignees: [], teams: [], estimatedMinutes: null,
  dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, parent: null, subs: [], request: null, overdue: false, unread: false, categories: [], vendors: [], parts: [], partsAvailable: null, pictures: [], files: [],
  createdBy: pat, completedAt: null, completedBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1, ...more,
});
const tap = order('w1', 1, 'Fix tap', { assignees: [me], priority: 'high', overdue: true, unread: true, estimatedMinutes: 90, dueDate: '2026-12-10' });
const lamp = order('w2', 2, 'Replace lamp', { createdBy: me });
const FORMATS = { day: (d: string) => `D${d}`, time: (t: string) => `T${t}` };

function serve(more: Record<string, unknown> = {}) {
  const groups: Record<string, object[]> = { assigned_to_me: [tap], created_by_me: [lamp], all_open: [], done: [order('w3', 3, 'Old job', { status: 'done', completedBy: pat, completedAt: '2026-12-14T20:00:00Z' })] };
  return stubServer({
    'GET /workorders/todo': (c: Call) => {
      const key = c.query.get('group')!;
      return { groups: [{ key, total: groups[key]!.length, items: groups[key] }] };
    },
    'GET /workorders/w1': tap,
    'GET /workorders/w2': lamp,
    'GET /workorders/:id/feed': { items: [], total: 0 },
    'POST /workorders/:id/read': { ok: true },
    ...more,
  });
}
const reads = (calls: Call[]) => calls.filter((c) => c.path.endsWith('/read'));

test('open work is listed in its groups, which can be folded, and done work has its own tab', async () => {
  const calls = serve();
  const { user } = renderRoutes(routes, '/workorders');
  const list = await screen.findByRole('region', { name: 'Work Orders' });
  expect(await within(list).findByRole('button', { name: 'Assigned to Me (1)' })).toHaveAttribute('aria-expanded', 'true');
  const row = within(list).getByRole('link', { name: /Fix tap/ });
  for (const text of ['#1', 'Requested by Pat Example', 'Overdue', 'High', 'Unread']) expect(row).toHaveTextContent(text);
  expect(within(list).queryByRole('button', { name: /All Open/ })).toBeNull();
  expect(calls.find((c) => c.path === '/workorders/todo')!.query.get('sort')).toBe('priority:desc');
  await user.click(within(list).getByRole('button', { name: 'Assigned to Me (1)' }));
  expect(within(list).queryByRole('link', { name: /Fix tap/ })).toBeNull();
  await user.click(within(list).getByRole('tab', { name: 'Done' }));
  expect(await within(list).findByRole('link', { name: /Old job/ })).toHaveTextContent('Completed by Pat Example');
});

test('only opening a work order on purpose counts as reading it', async () => {
  const calls = serve();
  const { user } = renderRoutes(routes, '/workorders');
  await screen.findByRole('heading', { name: 'Fix tap' });
  expect(reads(calls)).toHaveLength(0);
  await user.click(screen.getByRole('link', { name: /Fix tap/ }));
  await waitFor(() => expect(reads(calls)).toHaveLength(1));
});

test('unread work can all be marked as read from the list', async () => {
  const calls = serve({ 'POST /workorders/read-all': { ok: true } });
  const { user } = renderRoutes(routes, '/workorders');
  await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/workorders/read-all')).toBe(true));
});

test('the status can be changed from the list and from the details', async () => {
  const saved: Record<string, object> = { w1: tap, w2: lamp };
  const calls = serve({
    'GET /workorders/w1': () => saved.w1,
    'POST /workorders/:id/status': (c: Call) => {
      const id = c.path.split('/')[2]!;
      return (saved[id] = { ...saved[id], status: c.body.status });
    },
  });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.click(await screen.findByRole('button', { name: 'Status of Replace lamp: Open' }));
  await user.click(await screen.findByRole('menuitem', { name: 'On Hold' }));
  await waitFor(() => expect(calls.find((c) => c.path === '/workorders/w2/status')?.body).toEqual({ status: 'on_hold' }));
  const details = screen.getByRole('region', { name: 'Details' });
  await user.click(within(details).getByRole('radio', { name: 'In Progress' }));
  await waitFor(() => expect(within(details).getByRole('radio', { name: 'In Progress' })).toBeChecked());
});

test('a status that could not be saved goes back, with the reason', async () => {
  serve({ 'POST /workorders/:id/status': () => new Fail(403, 'forbidden', 'You do not have permission to do this.') });
  const { user } = renderRoutes(routes, '/workorders/w1');
  const details = await screen.findByRole('region', { name: 'Details' });
  await user.click(await within(details).findByRole('radio', { name: 'Done' }));
  expect(await screen.findByText('You do not have permission to do this.')).toBeInTheDocument();
  expect(within(details).getByRole('radio', { name: 'Open' })).toBeChecked();
});

test('the feed reads as sentences, and a live comment appears and is marked as read', async () => {
  const entries: object[] = [{ seq: 5, kind: 'change', verb: 'updated', actor: pat, at: '2026-12-15T20:40:00Z', changes: { priority: { from: 'high', to: 'low' } } }];
  const calls = serve({ 'GET /workorders/:id/feed': () => ({ items: entries, total: entries.length }) });
  renderRoutes(routes, '/workorders/w1');
  expect(await screen.findByText(/changed the priority from High to Low/)).toBeInTheDocument();
  await waitFor(() => expect(reads(calls).at(-1)?.body).toEqual({ seq: 5 }));
  entries.unshift({ seq: 9, kind: 'comment', actor: pat, at: '2026-12-15T20:45:00Z', comment: { id: 'c1', body: 'Ordered @Sam Sample the part', mentions: [me], files: [], editedAt: null } });
  sendLive({ type: 'commented', subjectType: 'workorder', subjectId: 'w1' });
  expect(await screen.findByText(/Ordered/)).toBeInTheDocument();
  await waitFor(() => expect(reads(calls).at(-1)?.body).toEqual({ seq: 9 }));
});

test('a comment is sent once, with who was mentioned, and an unsent one is kept', async () => {
  const calls = serve({ 'POST /workorders/w1/comments': () => new Promise((r) => setTimeout(() => r({ seq: 1 }), 30)), 'GET /people': { items: [{ ...pat, email: 'pat@example.com' }], total: 1 }, 'GET /teams': { items: [], total: 0 } });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.click(await screen.findByRole('button', { name: 'Comments' }));
  const box = screen.getByRole('textbox', { name: 'Write a comment' });
  expect(box).toHaveFocus();
  await user.type(box, 'Please look ');
  await user.click(screen.getByRole('button', { name: 'Mention someone' }));
  await user.click(await screen.findByRole('option', { name: /Pat Example/ }));
  expect(box).toHaveValue('Please look @Pat Example ');
  await user.click(screen.getByRole('link', { name: /Replace lamp/ }));
  await screen.findByRole('heading', { name: 'Replace lamp' });
  expect(screen.getByRole('textbox', { name: 'Write a comment' })).toHaveValue('');
  await user.click(screen.getByRole('link', { name: /Fix tap/ }));
  await screen.findByRole('heading', { name: 'Fix tap' });
  expect(screen.getByRole('textbox', { name: 'Write a comment' })).toHaveValue('Please look @Pat Example ');
  await user.dblClick(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Write a comment' })).toHaveValue(''));
  const sent = calls.filter((c) => c.method === 'POST' && c.path.endsWith('/comments'));
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toEqual({ body: 'Please look @Pat Example', mentions: [PAT], fileIds: [] });
});

test('only people who may comment or change the status are offered it', async () => {
  serve({ 'GET /me': meAs('full_user', ['workorder.view']) });
  renderRoutes(routes, '/workorders/w1');
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByText('Open')).toBeInTheDocument();
  for (const name of ['Edit', 'More actions', 'Send']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('button', { name: /Status of/ })).toBeNull();
});

test('a new work order sends people and teams, dates and time as the server expects', async () => {
  const team = { id: TEAM, name: 'Facilities', colour: 'green' };
  const calls = serve({ 'POST /workorders': lamp, 'GET /people': { items: [{ ...pat, email: 'pat@example.com' }], total: 1 }, 'GET /teams': { items: [team], total: 1 } });
  const { user } = renderRoutes(routes, '/workorders/create');
  const form = await screen.findByRole('form', { name: 'New Work Order' });
  await user.type(within(form).getByLabelText('Title'), 'Service boiler');
  await user.click(within(form).getByRole('button', { name: 'Assigned To' }));
  await user.click(await screen.findByRole('option', { name: /Pat Example/ }));
  await user.click(await screen.findByRole('option', { name: /Facilities/ }));
  await user.keyboard('{Escape}');
  await user.type(within(form).getByLabelText('Estimated Time'), '1h 30m');
  await user.type(within(form).getByLabelText('Due Date'), '2026-12-20');
  await user.click(within(form).getByRole('radio', { name: 'High' }));
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/workorders')?.body).toMatchObject({
    title: 'Service boiler', assigneeIds: [PAT], teamIds: [TEAM], estimatedMinutes: 90, dueDate: '2026-12-20', dueTime: null, startDate: null, priority: 'high', workType: 'reactive',
  }));
});

test('durations are read in the ways people write them', () => {
  const cases: [string, number | null][] = [['', null], ['1h', 60], ['1h 30m', 90], ['1:30', 90], ['1.5h', 90], ['45m', 45], ['45', 45], ['2 hours 5 minutes', 125], ['0', 0]];
  for (const [text, minutes] of cases) expect(parseDuration(text), text).toBe(minutes);
  for (const text of ['soon', '1h later', '-5', '1:75']) expect(parseDuration(text), text).toBeNaN();
  expect([null, 0, 45, 60, 1530].map(durationText)).toEqual(['', '0m', '45m', '1h', '25h 30m']);
});

test('changes are described in plain sentences', () => {
  const say = (verb: string, changes: object) => changeSentences({ verb, changes: changes as never }, FORMATS);
  expect(say('created', {})).toEqual(['created this work order']);
  expect(say('status_changed', { status: { from: 'open', to: 'on_hold' } })).toEqual(['changed the status from Open to On Hold']);
  expect(say('updated', { dueDate: { from: null, to: '2026-12-20' }, dueTime: { from: null, to: '15:00' } })).toEqual(['set the due date to D2026-12-20 at T15:00']);
  expect(say('updated', { dueTime: { from: '15:00', to: null } })).toEqual(['removed the due time']);
  expect(say('updated', { startDate: { from: '2026-12-01', to: null } })).toEqual(['removed the start date']);
  expect(say('updated', { assigneeIds: { from: ['A', 'B'], to: ['B', 'C', 'D'] } })).toEqual(['assigned C and D', 'unassigned A']);
  expect(say('updated', { categoryIds: { from: [], to: ['Safety'] }, title: { from: 'x', to: 'y' } })).toEqual(['added the category Safety', 'changed the title from “x” to “y”']);
  expect(say('updated', { description: { from: 'a', to: 'b' }, pictures: { from: [], to: ['p.jpg'] } })).toEqual(['changed the description', 'changed the pictures']);
  expect(say('updated', { estimatedMinutes: { from: 60, to: 90 }, locationId: { from: null, to: 'Roof' } })).toEqual(['changed the estimated time from 1h to 1h 30m', 'set the location to Roof']);
  expect(say('something_new', {})).toEqual(['updated this work order']);
});
