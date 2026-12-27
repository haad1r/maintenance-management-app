import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { type Call, Fail, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = { id: uuid(21), name: 'Pat Example', avatarUrl: null, active: true };
const base = { createdBy: person, createdAt: '2026-12-01T15:00:00Z', updatedAt: '2026-12-01T15:00:00Z', version: 4 };
const ref = (n: number, name: string) => ({ id: uuid(n), name, deleted: false });
const [boiler, pump] = [ref(5, 'Boiler'), ref(6, 'Pump')];
const meter = { ...ref(1, 'Run hours'), unit: 'hours' };
const plan = {
  ...base, id: uuid(40), name: 'Boiler care', description: 'Wear gloves.', active: true, mode: 'floating', startDate: '2026-12-01', horizonDays: 14, startDaysBefore: 2, priority: 'medium', estimatedMinutes: 90,
  targets: [{ id: uuid(61), asset: boiler, location: null, meter, startReading: null }, { id: uuid(62), asset: pump, location: null, meter: null, startReading: null }],
  intervals: [{ id: uuid(71), title: 'Monthly', description: 'Look inside.', procedure: ref(81, 'Monthly check'), time: { every: 1, unit: 'month' }, usage: null }, { id: uuid(72), title: 'Oil', description: '', procedure: null, time: { every: 1, unit: 'year' }, usage: 250 }],
  assignees: [person], teams: [], categories: [], vendors: [],
  upcoming: [{ targetId: uuid(61), date: '2027-02-01', intervalIds: [uuid(71)] }, { targetId: uuid(61), date: '2027-12-01', intervalIds: [uuid(71), uuid(72)] }],
  usage: [{ targetId: uuid(61), intervalId: uuid(72), at: 1450 }],
  openWork: 1,
};
const order = { id: uuid(9), number: 7, title: 'Boiler care: Monthly', status: 'open', priority: 'medium', categories: [], pictures: [], recurrence: null, parent: null, createdBy: null, request: null, automation: null, plan: ref(40, 'Boiler care'), completedAt: null, completedBy: null };
const page = (...items: object[]) => ({ items, total: items.length });
const place = (r: object) => ({ ...r, path: [], location: null, childCount: 0 });
const server = (more = {}) => stubServer({
  'GET /plans': page(plan),
  'GET /plans/:id': plan,
  'GET /assets': page(place(boiler), place(pump)),
  'GET /locations': page(),
  'GET /meters': page({ ...meter, asset: boiler, location: null, last: null, pictures: [] }),
  'GET /procedures': page({ ...ref(81, 'Monthly check'), fieldCount: 3 }),
  'GET /people': page({ ...person, email: 'pat@example.org' }),
  'GET /teams': page(),
  'GET /workorders': page(order),
  ...more,
});
const sent = (calls: Call[], method: string) => calls.filter((c) => c.method === method).map((c) => [c.path, c.body]);
const details = async () => within(await screen.findByRole('region', { name: 'Details' }));

test('a plan is made for two assets with three sets of tasks, and shows its next dates while typing', async () => {
  const calls = server({ 'POST /plans': plan });
  const { user, router } = renderRoutes(routes, '/plans/create');
  const form = await details();
  const group = (name: string) => within(screen.getByRole('group', { name }));
  const pick = async (where: ReturnType<typeof within>, label: string, option: string) => {
    await user.click(where.getByRole('button', { name: label }));
    await user.click(await screen.findByRole('option', { name: new RegExp(option) }));
  };
  await user.type(form.getByLabelText('Name'), 'Boiler care');
  await pick(group('Asset 1'), 'Asset', 'Boiler');
  await user.click(form.getByRole('button', { name: 'Add Asset' }));
  await pick(group('Asset 2'), 'Asset', 'Pump');

  await user.type(group('Tasks 1').getByLabelText('Title'), 'Monthly');
  await pick(group('Tasks 1'), 'Procedure', 'Monthly check');
  await user.clear(form.getByLabelText('Start Date'));
  await user.type(form.getByLabelText('Start Date'), '2030-01-31');
  expect(await form.findByText('02/28/2030')).toBeInTheDocument();
  await user.click(form.getByRole('button', { name: 'Add Tasks' }));
  await user.type(group('Tasks 2').getByLabelText('Title'), 'Quarterly');
  await user.clear(group('Tasks 2').getByLabelText('Every'));
  await user.type(group('Tasks 2').getByLabelText('Every'), '3');
  expect((await form.findByText('04/30/2030')).closest('li')).toHaveTextContent('Monthly, Quarterly');
  await user.click(form.getByRole('button', { name: 'Add Tasks' }));
  await user.type(group('Tasks 3').getByLabelText('Title'), 'Oil');
  await user.click(group('Tasks 3').getByRole('radio', { name: 'Usage' }));
  await user.type(group('Tasks 3').getByLabelText('After (meter units)'), '250');
  await user.click(form.getByRole('radio', { name: 'From Last Time' }));

  // Usage needs a meter for each of them.
  await user.click(form.getByRole('button', { name: 'Create' }));
  expect(await group('Asset 2').findByText(/Choose a meter/)).toBeInTheDocument();
  await pick(group('Asset 1'), 'Meter', 'Run hours');
  await user.type(group('Asset 1').getByLabelText('Count From (hours)'), '1,200');
  await pick(group('Asset 2'), 'Meter', 'Run hours');
  await pick(form as ReturnType<typeof within>, 'Assigned To', 'Pat Example');
  await user.keyboard('{Escape}');
  await user.click(form.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/plans/${uuid(40)}`));
  const body = sent(calls, 'POST')[0]![1] as any;
  expect(body).toMatchObject({ name: 'Boiler care', startDate: '2030-01-31', mode: 'floating', horizonDays: 14, startDaysBefore: 0, assigneeIds: [person.id], teamIds: [], priority: 'none', estimatedMinutes: null });
  expect(body.targets.map(({ id: _, ...t }: any) => t)).toEqual([{ assetId: uuid(5), locationId: null, meterId: uuid(1), startReading: 1200 }, { assetId: uuid(6), locationId: null, meterId: uuid(1), startReading: null }]);
  expect(body.intervals.map(({ id: _, ...i }: any) => i)).toEqual([
    { title: 'Monthly', description: '', procedureId: uuid(81), time: { every: 1, unit: 'month' }, usage: null },
    { title: 'Quarterly', description: '', procedureId: null, time: { every: 3, unit: 'month' }, usage: null },
    { title: 'Oil', description: '', procedureId: null, time: null, usage: 250 },
  ]);
}, 60_000);

test('the details show what comes up, at which reading, and what was made', async () => {
  server();
  renderRoutes(routes, `/plans/${uuid(40)}`);
  const d = await details();
  expect(await d.findByText('02/01/2027')).toBeInTheDocument();
  expect(d.getByText('12/01/2027').closest('li')).toHaveTextContent('Monthly, Oil');
  expect(d.getByText('Every year or every 250 hours, whichever comes first')).toBeInTheDocument();
  expect(d.getByText('Oil at 1,450 hours')).toBeInTheDocument();
  expect(d.getByRole('link', { name: 'Monthly check' })).toHaveAttribute('href', `/procedures/${uuid(81)}`);
  expect(await d.findByRole('link', { name: /Boiler care: Monthly/ })).toHaveAttribute('href', `/workorders/${uuid(9)}`);
  expect(d.getByText('From Boiler care')).toBeInTheDocument();
});

test('a plan is paused and resumed', async () => {
  let now: object = plan;
  const calls = server({ 'GET /plans/:id': () => now, 'PATCH /plans/:id': () => (now = { ...plan, active: false, upcoming: [], usage: [], version: 5 }) });
  const { user } = renderRoutes(routes, `/plans/${uuid(40)}`);
  const d = await details();
  await user.click(await d.findByRole('switch', { name: 'Active' }));
  expect(await d.findByText('This plan is paused. Nothing is made until it is switched on again.')).toBeInTheDocument();
  await user.click(d.getByRole('switch', { name: 'Active' }));
  await waitFor(() => expect(sent(calls, 'PATCH').map(([, body]) => body)).toEqual([{ version: 4, active: false }, { version: 5, active: true }]));
});

test('it asks before a changed schedule replaces work, and not for other changes', async () => {
  const calls = server({ 'PATCH /plans/:id': plan });
  const { user, router } = renderRoutes(routes, `/plans/${uuid(40)}/edit`);
  const form = await details();
  const meters = await form.findByRole('button', { name: 'Meter: Run hours' });
  expect(meters).toBeInTheDocument();
  await user.type(form.getByLabelText('Name'), '!');
  // The second asset has no meter yet, which the tasks by usage need.
  await user.click(within(screen.getByRole('group', { name: 'Asset 2' })).getByRole('button', { name: 'Remove Asset 2' }));
  await user.click(form.getByRole('button', { name: 'Update' }));
  const dialog = await screen.findByRole('dialog', { name: 'Change the schedule?' });
  expect(sent(calls, 'PATCH')).toHaveLength(0);
  await user.click(within(dialog).getByRole('button', { name: 'Change Schedule' }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/plans/${uuid(40)}`));
  expect(sent(calls, 'PATCH')[0]![1]).toMatchObject({ version: 4, name: 'Boiler care!', targets: [{ id: uuid(61) }] });
});

test('nothing is asked when the schedule stays, and the server has the last word', async () => {
  const one = { ...plan, targets: [plan.targets[0]] };
  const calls = server({ 'GET /plans/:id': one, 'PATCH /plans/:id': new Fail(422, 'invalid', 'This would make too many.', { horizonDays: 'Choose fewer days.' }) });
  const { user } = renderRoutes(routes, `/plans/${uuid(40)}/edit`);
  const form = await details();
  await user.type(await form.findByLabelText('Name'), '!');
  await user.click(form.getByRole('button', { name: 'Update' }));
  expect(await form.findByText('Choose fewer days.')).toBeInTheDocument();
  expect(sent(calls, 'PATCH')).toHaveLength(1);
});
