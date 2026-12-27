import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { Permission } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { type Call, Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = { id: uuid(21), name: 'Pat Example', avatarUrl: null, active: true };
const base = { createdBy: person, createdAt: '2026-12-01T15:00:00Z', updatedAt: '2026-12-01T15:00:00Z', version: 4 };
const boiler = { id: uuid(5), name: 'Boiler', deleted: false };
const meter = { id: uuid(1), name: 'Run hours', unit: 'hours', deleted: false, asset: boiler };
const order = { kind: 'create_workorder', templateId: null, title: 'Service the boiler', description: '', priority: 'high', assigneeIds: [person.id], teamIds: [uuid(31)], dueInDays: 3 };
const automation = {
  ...base, id: uuid(40), name: 'Service when due', description: 'Keeps it running.', enabled: true,
  triggers: [{ meterId: meter.id, when: 'above', value: 1000, upTo: null }],
  conditions: [{ kind: 'asset_status', is: ['online'] }, { kind: 'hours', weekdays: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' }],
  actions: [order], throttleHours: 24,
  meters: [meter], templates: [], people: [person], teams: [{ id: uuid(31), name: 'Building crew', colour: 'teal' }],
  lastRun: { at: '2026-12-15T20:40:00Z', outcome: 'ran' },
};
const runs = [
  { id: uuid(51), at: '2026-12-15T20:40:00Z', outcome: 'ran', reason: '', meter, value: 1204.5, results: [{ kind: 'create_workorder', ok: true, message: '', ref: { type: 'workorder', id: uuid(9), number: 7 } }, { kind: 'change_asset_status', ok: false, message: 'The meter no longer belongs to an asset.', ref: null }] },
  { id: uuid(52), at: '2026-12-14T20:40:00Z', outcome: 'skipped', reason: 'The asset was Offline.', meter, value: 1200, results: [] },
];
const page = (...items: object[]) => ({ items, total: items.length });
const server = (more = {}) => stubServer({
  'GET /automations': page(automation),
  'GET /automations/:id': automation,
  'GET /automations/:id/runs': page(...runs),
  'GET /meters': page({ ...meter, location: null, last: null, pictures: [] }),
  'GET /meters/:id': meter,
  'GET /assets': page({ ...boiler, path: [], location: null, childCount: 0 }),
  'GET /people': page({ ...person, email: 'pat@example.org' }),
  'GET /teams': page({ id: uuid(31), name: 'Building crew', colour: 'teal' }),
  'GET /templates': page(),
  ...more,
});
const sent = (calls: Call[], method: string) => calls.filter((c) => c.method === method).map((c) => [c.path, c.body]);

test('an automation is built from two triggers, both conditions and every action', async () => {
  const calls = server({ 'POST /automations': automation });
  const { user, router } = renderRoutes(routes, '/automations/create');
  const group = (name: string) => within(screen.getByRole('group', { name }));
  const pick = async (where: ReturnType<typeof within>, label: string, option: string) => {
    await user.click(where.getByRole('button', { name: label }));
    await user.click(await screen.findByRole('option', { name: new RegExp(option) }));
  };
  const select = async (where: ReturnType<typeof within>, label: string, option: string) => {
    await user.click(where.getByRole('combobox', { name: label }));
    await user.click(await screen.findByRole('option', { name: option }));
  };
  await user.type(await screen.findByLabelText('Name'), 'Service when due');
  await pick(group('Trigger 1'), 'Meter', 'Run hours');
  await select(group('Trigger 1'), 'Reading Is', 'Above');
  await user.type(group('Trigger 1').getByLabelText('Limit (hours)'), '1,000');
  await user.click(screen.getByRole('button', { name: 'Add Trigger' }));
  await pick(group('Trigger 2'), 'Meter', 'Run hours');
  await select(group('Trigger 2'), 'Reading Is', 'Outside');
  await user.type(group('Trigger 2').getByLabelText('From (hours)'), '5');
  await user.type(group('Trigger 2').getByLabelText('To (hours)'), '10');

  const add = async (button: string, item: string) => {
    await user.click(screen.getByRole('button', { name: button }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
  };
  await add('Add Condition', 'Asset Status');
  await user.click(group('Condition 1').getByRole('checkbox', { name: 'Online' }));
  await add('Add Condition', 'Days and Hours');
  await user.click(group('Condition 2').getByRole('checkbox', { name: 'Friday' }));
  await user.type(screen.getByLabelText('Wait Before Running Again (hours)'), '24');

  await add('Add Action', 'Create Work Order');
  await user.type(group('Action 1').getByLabelText('Title'), 'Service the boiler');
  await user.click(group('Action 1').getByRole('radio', { name: 'High' }));
  await pick(group('Action 1'), 'Assign To', 'Pat Example');
  await user.click(await screen.findByRole('option', { name: /Building crew/ }));
  await user.keyboard('{Escape}');
  await user.type(group('Action 1').getByLabelText('Due After (days)'), '3');
  await add('Add Action', 'Create Request');
  await user.type(group('Action 2').getByLabelText('Title'), 'Look at it');
  await add('Add Action', 'Change Asset Status');
  await select(group('Action 3'), 'New Status', 'Offline');
  await user.click(group('Action 3').getByRole('radio', { name: 'Planned' }));
  await add('Add Action', 'Send Notification');
  await pick(group('Action 4'), 'Who to Tell', 'Pat Example');
  await user.keyboard('{Escape}');
  await user.type(group('Action 4').getByLabelText('Message'), 'Shut the valve.');

  await user.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/automations/${uuid(40)}`));
  expect(sent(calls, 'POST')).toEqual([['/automations', {
    name: 'Service when due', description: '', throttleHours: 24,
    triggers: [{ meterId: uuid(1), when: 'above', value: 1000, upTo: null }, { meterId: uuid(1), when: 'outside', value: 5, upTo: 10 }],
    conditions: [{ kind: 'asset_status', is: ['online'] }, { kind: 'hours', weekdays: [1, 2, 3, 4], from: '08:00', to: '17:00' }],
    actions: [
      { ...order, templateId: null },
      { kind: 'create_request', title: 'Look at it', description: '', priority: 'none' },
      { kind: 'change_asset_status', status: 'offline', downtimeType: 'planned', reason: '' },
      { kind: 'notify', userIds: [person.id], teamIds: [], message: 'Shut the valve.' },
    ],
  }]]);
}, 60_000);

test('what is wrong is said beside the row it is about, also by the server', async () => {
  server({ 'POST /automations': new Fail(422, 'invalid', 'Please check the fields.', { 'actions.0': 'You may not do this yourself, so an automation cannot do it for you.' }) });
  const { user } = renderRoutes(routes, '/automations/create');
  await user.click(await screen.findByRole('button', { name: 'Create' }));
  expect(await within(screen.getByRole('group', { name: 'Trigger 1' })).findByText('Choose a meter.')).toBeInTheDocument();
  expect(screen.getByText('Add at least one action.')).toBeInTheDocument();
  await user.type(screen.getByLabelText('Name'), 'X');
  await user.click(within(screen.getByRole('group', { name: 'Trigger 1' })).getByRole('button', { name: 'Meter' }));
  await user.click(await screen.findByRole('option', { name: /Run hours/ }));
  await user.type(screen.getByLabelText('Limit (hours)'), '10');
  await user.click(screen.getByRole('button', { name: 'Add Action' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Create Request' }));
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await within(screen.getByRole('group', { name: 'Action 1' })).findByText('Enter a title.')).toBeInTheDocument();
  await user.type(within(screen.getByRole('group', { name: 'Action 1' })).getByLabelText('Title'), 'Look');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await within(screen.getByRole('group', { name: 'Action 1' })).findByText(/You may not do this yourself/)).toBeInTheDocument();
});

test('the details say in words what it does and what came of it', async () => {
  const calls = server({ 'POST /automations/:id/enabled': { ...automation, enabled: false } });
  const { user } = renderRoutes(routes, `/automations/${uuid(40)}`);
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByText(/is above 1,000 hours/)).toBeInTheDocument();
  expect(within(details).getByText('The asset is Online')).toBeInTheDocument();
  expect(within(details).getByText('Monday to Friday, from 8:00 AM to 5:00 PM')).toBeInTheDocument();
  expect(within(details).getByText('At least 24 hours since it last ran')).toBeInTheDocument();
  expect(within(details).getByText('Create a work order: Service the boiler')).toBeInTheDocument();
  expect(within(details).getByText(/For Pat Example, Building crew/)).toBeInTheDocument();
  expect(await within(details).findByRole('link', { name: '#7' })).toHaveAttribute('href', `/workorders/${uuid(9)}`);
  expect(within(details).getByText(/The meter no longer belongs to an asset/)).toBeInTheDocument();
  expect(within(details).getByText('The asset was Offline.')).toBeInTheDocument();
  await user.click(within(details).getByRole('switch', { name: 'Enabled' }));
  await waitFor(() => expect(sent(calls, 'POST')).toEqual([[`/automations/${uuid(40)}/enabled`, { enabled: false }]]));
});

test('the list starts with those that are on, and can show the others', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/automations');
  expect(await screen.findByRole('button', { name: 'Enabled: Yes' })).toBeInTheDocument();
  await waitFor(() => expect(calls.some((c) => c.path === '/automations' && c.query.get('filter')?.includes('"enabled"'))).toBe(true));
  await user.click(screen.getByRole('button', { name: 'Clear Enabled' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/automations' && !c.query.get('filter')?.includes('"enabled"'))).toBe(true));
  expect(screen.getByRole('button', { name: 'Enabled' })).toBeInTheDocument();
});

test('an existing one opens with what it holds, and saves only as its version', async () => {
  const calls = server({ 'PATCH /automations/:id': automation });
  const { user } = renderRoutes(routes, `/automations/${uuid(40)}/edit`);
  expect(await screen.findByLabelText('Name')).toHaveValue('Service when due');
  expect(screen.getByLabelText('Limit (hours)')).toHaveValue('1000');
  expect(screen.getByRole('button', { name: 'Assign To: Pat Example, Building crew' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Remove Condition 1' }));
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(sent(calls, 'PATCH')).toHaveLength(1));
  expect(sent(calls, 'PATCH')[0]![1]).toMatchObject({ version: 4, triggers: automation.triggers, conditions: [automation.conditions[1]], actions: automation.actions });
});

test('only actions that one may do oneself are offered', async () => {
  server({ 'GET /me': meAs('full_user', ['automation.view', 'automation.create', 'meter.view', 'request.create'] as Permission[]) });
  const { user } = renderRoutes(routes, '/automations/create');
  await user.click(await screen.findByRole('button', { name: 'Add Action' }));
  expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual(['Create Request', 'Send Notification']);
});
