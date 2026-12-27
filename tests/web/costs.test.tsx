import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ROLE_PRESETS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { changeSentences } from '../../src/web/pages/workorders/sentences';
import { type Call, Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const me = { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true };
const pat = { id: '7b0c2f6e-3a51-4c8e-9d27-5f1e8a6b4c02', name: 'Pat Example', avatarUrl: null, active: true };
const FILTER = '33333333-3333-4333-8333-333333333333';
const HALL = '11111111-1111-4111-8111-111111111111';
const SHED = '22222222-2222-4222-8222-222222222222';
const ref = (id: string, name: string) => ({ id, name, deleted: false });
const order = {
  id: 'w1', number: 1, title: 'Change the filter', description: '', status: 'open', priority: 'none', workType: 'reactive', location: null, asset: null, assignees: [], teams: [], estimatedMinutes: null,
  dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, parent: null, subs: [], request: null, correctiveOf: null, procedure: null, template: null, overdue: false, unread: false, shared: false, categories: [], vendors: [],
  parts: [] as object[], partsAvailable: null as boolean | null, pictures: [], files: [], createdBy: me, completedAt: null, completedBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1,
};
const planned = { part: ref(FILTER, 'Air filter'), location: ref(HALL, 'Hall'), quantity: 2 };
const time = { id: 't1', person: pat, type: 'work', workedOn: '2026-12-15', minutes: 50, running: false, startedAt: null, rateCents: 3333, costCents: 2778, note: 'Cleaned it' };
const used = { id: 'p1', part: ref(FILTER, 'Air filter'), location: ref(HALL, 'Hall'), quantity: 2.5, unitCostCents: 1299, costCents: 3248, by: pat };
const crane = { id: 'c1', description: 'Crane', amountCents: 12345, vendor: null, by: pat };
const costs = { time: [time], parts: [used], other: [crane], totals: { minutes: 50, labourCents: 2778, partsCents: 3248, otherCents: 12345, totalCents: 18371 } };
const nothing = { time: [], parts: [], other: [], totals: { minutes: 0, labourCents: 0, partsCents: 0, otherCents: 0, totalCents: 0 } };
const part = { id: FILTER, name: 'Air filter', description: '', code: null, types: [], quantity: 1, needsRestock: false, unitCostCents: 1299, leadTimeDays: null, assets: [], teams: [], vendors: [], pictures: [], files: [], createdBy: me, createdAt: order.createdAt, updatedAt: order.createdAt, version: 1, stock: [{ location: ref(HALL, 'Hall'), area: '', quantity: 1, minimum: null, maximum: null, needsRestock: false }] };
const place = (id: string, name: string) => ({ id, name, description: '', address: '', code: null, parent: null, path: [], childCount: 0, teams: [], vendors: [], pictures: [], files: [], createdBy: me, createdAt: order.createdAt, updatedAt: order.createdAt, version: 1 });
const list = (...items: object[]) => ({ items, total: items.length });

const serve = (more: Record<string, unknown> = {}) => stubServer({
  'GET /workorders/todo': (c: Call) => ({ groups: [{ key: c.query.get('group'), total: 0, items: [] }] }),
  'GET /workorders': list(order),
  'GET /workorders/w1': order,
  'GET /workorders/w1/costs': costs,
  'GET /workorders/w1/feed': list(),
  'POST /workorders/w1/read': { ok: true },
  'GET /parts': list(part),
  [`GET /parts/${FILTER}`]: part,
  'GET /locations': list(place(HALL, 'Hall'), place(SHED, 'Shed')),
  'GET /people': list({ ...pat, email: 'pat@example.com', status: 'active', role: ref('r1', 'Full User'), teams: [], visibility: null, schedulable: true, hourlyRateCents: null, lastVisitAt: null, version: 1 }),
  'GET /vendors': list(),
  ...more,
});
const section = () => screen.findByRole('region', { name: 'Time & Cost Tracking' });
const group = async (name: string) => within(await section()).findByRole('group', { name });
const sent = (calls: Call[], method: string) => calls.filter((c) => c.method === method && !c.path.endsWith('/read'));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
afterEach(() => vi.useRealTimers());

test('each kind shows its total, and all of them together', async () => {
  serve();
  renderRoutes(routes, '/workorders/w1');
  expect(await group('Parts')).toHaveTextContent('$32.48');
  expect(await group('Parts')).toHaveTextContent('2.5 units');
  expect(await group('Time')).toHaveTextContent('50m');
  expect(await group('Time')).toHaveTextContent('$27.78');
  expect(await group('Other Costs')).toHaveTextContent('$123.45');
  expect(await section()).toHaveTextContent('Total$183.71');
});

test('time is added, changed and removed', async () => {
  const calls = serve({ 'POST /workorders/w1/time': { id: 't2' }, 'PATCH /workorders/w1/time/t1': { ok: true }, 'DELETE /workorders/w1/time/t1': { ok: true } });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.click(within(await group('Time')).getByRole('button', { name: 'Add Time' }));
  let dialog = await screen.findByRole('dialog', { name: 'Add Time' });
  await user.type(within(dialog).getByLabelText('Time Spent'), 'soon');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('Enter a time such as 1h 30m.')).toBeInTheDocument();
  await user.clear(within(dialog).getByLabelText('Time Spent'));
  await user.type(within(dialog).getByLabelText('Time Spent'), '1h 30m');
  await user.type(within(dialog).getByLabelText('Note'), 'Again');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await closed();
  const [added] = sent(calls, 'POST');
  expect(added!.body).toMatchObject({ type: 'work', minutes: 90, note: 'Again' });
  expect(added!.body).not.toHaveProperty('userId');
  expect(added!.body).not.toHaveProperty('rateCents');
  await user.click(within(await group('Time')).getByRole('button', { name: /Pat Example/ }));
  dialog = await screen.findByRole('dialog', { name: 'Edit Time' });
  expect(within(dialog).getByLabelText('Time Spent')).toHaveValue('50m');
  await user.clear(within(dialog).getByLabelText('Hourly Rate'));
  await user.type(within(dialog).getByLabelText('Hourly Rate'), '40');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await closed();
  expect(sent(calls, 'PATCH')[0]!.body).toMatchObject({ minutes: 50, rateCents: 4000, workedOn: '2026-12-15' });
  await user.click(within(await group('Time')).getByRole('button', { name: /Pat Example/ }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
  await closed();
  expect(sent(calls, 'DELETE').map((c) => c.path)).toEqual(['/workorders/w1/time/t1']);
});

test('a used part takes its only location, and going below zero is said before and after', async () => {
  const calls = serve({ 'POST /workorders/w1/parts': { id: 'p2', left: -2 } });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.click(within(await group('Parts')).getByRole('button', { name: 'Add Part' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add Part' });
  await user.click(within(dialog).getByRole('button', { name: 'Part' }));
  await user.click(await screen.findByRole('option', { name: /Air filter/ }));
  expect(await within(dialog).findByRole('button', { name: 'Location: Hall' })).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('Units Used'), '3');
  expect(within(dialog).getByText(/Only 1 on record there/)).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await closed();
  expect(sent(calls, 'POST')[0]!.body).toEqual({ partId: FILTER, locationId: HALL, quantity: 3 });
  expect(await screen.findByText(/Hall now has −2 on record/)).toBeInTheDocument();
});

test('what was used is changed and put back', async () => {
  const calls = serve({ 'PATCH /workorders/w1/parts/p1': { id: 'p1', left: 1 }, 'DELETE /workorders/w1/parts/p1': { ok: true } });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.click(within(await group('Parts')).getByRole('button', { name: /Air filter/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Edit Part Used' });
  await user.clear(within(dialog).getByLabelText('Units Used'));
  await user.type(within(dialog).getByLabelText('Units Used'), '1');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await closed();
  expect(sent(calls, 'PATCH')[0]!.body).toEqual({ locationId: HALL, quantity: 1 });
  await user.click(within(await group('Parts')).getByRole('button', { name: /Air filter/ }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Put Back' }));
  await closed();
  expect(sent(calls, 'DELETE').map((c) => c.path)).toEqual(['/workorders/w1/parts/p1']);
});

test('another cost is added, and a refusal is shown in the dialog', async () => {
  let refused = true;
  const calls = serve({ 'POST /workorders/w1/other': () => (refused ? new Fail(422, 'invalid', 'Please check the highlighted fields.', { amountCents: 'This amount is too large.' }) : { id: 'c2' }), 'DELETE /workorders/w1/other/c1': { ok: true } });
  const { user } = renderRoutes(routes, '/workorders/w1');
  await user.click(within(await group('Other Costs')).getByRole('button', { name: 'Add Other Cost' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add Other Cost' });
  await user.type(within(dialog).getByLabelText('Description'), 'Crane');
  await user.type(within(dialog).getByLabelText('Amount'), '1,200.50');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('This amount is too large.')).toBeInTheDocument();
  refused = false;
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await closed();
  expect(sent(calls, 'POST').at(-1)!.body).toEqual({ description: 'Crane', amountCents: 120050, vendorId: null });
  await user.click(within(await group('Other Costs')).getByRole('button', { name: /Crane/ }));
  await user.click(within(await screen.findByRole('dialog', { name: 'Edit Other Cost' })).getByRole('button', { name: 'Remove' }));
  await closed();
  expect(sent(calls, 'DELETE')[0]!.path).toBe('/workorders/w1/other/c1');
});

test('a running timer counts on screen from when it began, also after loading the page again', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-15T16:05:30Z') });
  const running = { ...time, id: 't9', person: me, minutes: null, running: true, startedAt: '2026-12-15T15:00:00Z', rateCents: 3333, costCents: 0, note: '' };
  let now: object = { ...nothing, time: [running] };
  const calls = serve({
    'GET /workorders/w1/costs': () => now,
    'POST /workorders/w1/timer/stop': () => (now = nothing, { ok: true }),
    'POST /workorders/w1/timer/start': () => (now = { ...nothing, time: [running] }, { ok: true }),
  });
  const { user } = renderRoutes(routes, '/workorders/w1');
  expect(await within(await section()).findByRole('timer')).toHaveTextContent('1:05:30');
  vi.advanceTimersByTime(2000);
  await waitFor(() => expect(screen.getByRole('timer')).toHaveTextContent('1:05:32'));
  await user.click(screen.getByRole('button', { name: 'Stop Timer' }));
  await user.click(await screen.findByRole('button', { name: 'Start Timer' }));
  expect(await screen.findByRole('timer')).toBeInTheDocument();
  expect(sent(calls, 'POST').map((c) => c.path)).toEqual(['/workorders/w1/timer/stop', '/workorders/w1/timer/start']);
});

test('without the permission there are hours but no money', async () => {
  const hidden = { time: [{ ...time, rateCents: null, costCents: null }], parts: [{ ...used, unitCostCents: null, costCents: null }], other: [{ ...crane, amountCents: null }], totals: { minutes: 50, labourCents: null, partsCents: null, otherCents: null, totalCents: null } };
  serve({ 'GET /me': meAs('full_user', ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view')), 'GET /workorders/w1/costs': hidden });
  const { user } = renderRoutes(routes, '/workorders/w1');
  expect(await group('Time')).toHaveTextContent('50m');
  expect(await group('Other Costs')).toHaveTextContent('Crane');
  expect((await section()).textContent).not.toMatch(/\$|Total/);
  expect(within(await section()).queryByRole('button', { name: 'Add Other Cost' })).toBeNull();
  await user.click(within(await group('Time')).getByRole('button', { name: 'Add Time' }));
  expect(within(await screen.findByRole('dialog')).queryByLabelText('Hourly Rate')).toBeNull();
});

test('those who only do the work change their own entries, and others only look', async () => {
  serve({ 'GET /me': meAs('full_user', ['workorder.view', 'workorder.change_status', 'part.view', 'cost.view']), 'GET /workorders/w1': { ...order, createdBy: pat }, 'GET /workorders/w1/costs': { ...costs, time: [time, { ...time, id: 't3', person: me }] } });
  renderRoutes(routes, '/workorders/w1');
  const rows = within(await group('Time'));
  expect(await rows.findByRole('button', { name: /Sam Sample/ })).toBeInTheDocument();
  expect(rows.queryByRole('button', { name: /Pat Example/ })).toBeNull();
  expect(rows.getByText('Pat Example')).toBeInTheDocument();
});

test('those who cannot work on it see only what was written down', async () => {
  serve({ 'GET /me': meAs('full_user', ['workorder.view']), 'GET /workorders/w1/costs': costs });
  renderRoutes(routes, '/workorders/w1');
  await within(await group('Time')).findByText('Pat Example');
  expect(within(await section()).queryAllByRole('button')).toEqual([]);
});

test('planned parts are chosen in the form, checked, and used from the details', async () => {
  const wo = { ...order, parts: [planned], partsAvailable: false };
  const calls = serve({ 'GET /workorders/w1': wo, 'GET /workorders/w1/costs': nothing, 'PATCH /workorders/w1': wo });
  const { user, router } = renderRoutes(routes, '/workorders/w1');
  const parts = await group('Parts');
  expect(parts).toHaveTextContent('2 planned');
  expect(parts).toHaveTextContent('Not enough in stock');
  await user.click(within(parts).getByRole('button', { name: 'Use Air filter' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add Part' });
  expect(within(dialog).getByLabelText('Units Used')).toHaveValue('2');
  expect(within(dialog).getByRole('button', { name: 'Location: Hall' })).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await router.navigate('/workorders/w1/edit');
  await user.click(within(await screen.findByRole('form', { name: 'Edit Work Order' })).getByRole('button', { name: 'Add Part' }));
  const [first, second] = screen.getAllByRole('group', { name: /^Part \d$/ }) as [HTMLElement, HTMLElement];
  expect(within(first).getByLabelText('Quantity')).toHaveValue('2');
  await user.click(screen.getByRole('button', { name: 'Update' }));
  expect(await within(second).findByText('Choose a part.')).toBeInTheDocument();
  await user.click(within(second).getByRole('button', { name: 'Remove part 2' }));
  await user.clear(within(first).getByLabelText('Quantity'));
  await user.type(within(first).getByLabelText('Quantity'), '4');
  await user.click(within(first).getByRole('button', { name: 'Remove Hall' }));
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(sent(calls, 'PATCH')[0]?.body.parts).toEqual([{ partId: FILTER, locationId: null, quantity: 4 }]));
});

test('a part starts a new work order that plans it', async () => {
  serve({ 'GET /choices/:kind': { items: [] } });
  const { user } = renderRoutes(routes, `/parts/${FILTER}`);
  await user.click(await screen.findByRole('button', { name: 'Use in New Work Order' }));
  expect(within(await screen.findByRole('group', { name: 'Part 1' })).getByRole('button', { name: 'Part: Air filter' })).toBeInTheDocument();
});

test('the table shows parts and whether they are there', async () => {
  serve({ 'GET /workorders': list({ ...order, parts: [planned], partsAvailable: false }) });
  renderRoutes(routes, '/workorders?view=table');
  const row = await screen.findByRole('row', { name: /Change the filter/ });
  expect(row).toHaveTextContent('Air filter');
  expect(row).toHaveTextContent('Missing');
});

test('an hourly rate is set for a person by those who may see costs', async () => {
  const person = { ...pat, email: 'pat@example.com', status: 'active', role: ref('7b0c2f6e-3a51-4c8e-9d27-5f1e8a6b4c03', 'Full User'), teams: [], visibility: null, schedulable: true, hourlyRateCents: 2550, lastVisitAt: null, version: 1 };
  const calls = serve({ [`GET /people/${pat.id}`]: person, 'GET /people/invites': list(), 'GET /roles': list(), [`PATCH /people/${pat.id}`]: person });
  const { user } = renderRoutes(routes, `/users/${pat.id}/edit`);
  const box = await screen.findByLabelText('Hourly Rate');
  expect(box).toHaveValue('25.50');
  await user.clear(box);
  await user.type(box, '30');
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(sent(calls, 'PATCH')[0]?.body.hourlyRateCents).toBe(3000));
});

test('the history tells what was done in plain words', () => {
  const formats = { day: (d: string) => d, time: (t: string) => t };
  const say = (verb: string, changes: object) => changeSentences({ verb, changes: changes as never }, formats)[0];
  const to = (v: unknown, from: unknown = null) => ({ from, to: v });
  expect(say('time_added', { person: to('Pat'), minutes: to(90) })).toBe('recorded 1h 30m for Pat');
  expect(say('time_changed', { person: to('Pat'), minutes: to(90, 60) })).toBe('changed the time of Pat from 1h to 1h 30m');
  expect(say('time_changed', { person: to('Pat'), minutes: to(90, 90) })).toBe('changed the time entry of Pat');
  expect(say('time_removed', { person: to('Pat'), minutes: to(null) })).toBe('removed the time of Pat');
  expect(say('timer_started', {})).toBe('started a timer');
  expect(say('part_used', { part: to('Filter'), quantity: to(1) })).toBe('used 1 unit of Filter');
  expect(say('part_use_changed', { part: to('Filter'), quantity: to(2, 1) })).toBe('changed the use of Filter from 1 unit to 2 units');
  expect(say('part_use_changed', { part: to('Filter'), quantity: to(2, 2) })).toBe('changed where Filter was taken from');
  expect(say('part_put_back', { part: to('Filter'), quantity: to(2) })).toBe('put back 2 units of Filter');
  expect(say('other_cost_added', { description: to('Crane') })).toBe('added the cost “Crane”');
  expect(say('other_cost_removed', { description: to('Crane') })).toBe('removed the cost “Crane”');
  expect(say('updated', { parts: to(['2 × Filter'], []) })).toBe('added the part 2 × Filter');
});
