import { screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { type Permission, ROLE_PRESETS, type RolePreset } from '../../src/shared/permissions';
import { restockQuantity } from '../../src/shared/stock';
import { routes } from '../../src/web/app';
import { Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const person = { id: 'u2', name: 'Pat Example', avatarUrl: null, active: true };
const HALL = '11111111-1111-4111-8111-111111111111';
const FILTER = '22222222-2222-4222-8222-222222222222';
const BELT = '33333333-3333-4333-8333-333333333333';
const SHOP = '44444444-4444-4444-8444-444444444444';
const [L1, L2] = ['55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666'];
const ref = (id: string, name: string) => ({ id, name, deleted: false });
const base = { pictures: [], files: [], createdBy: person, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 4 };
const me = (preset: RolePreset = 'administrator', on = true, permissions: Permission[] = ROLE_PRESETS[preset].permissions, more = {}) => {
  const m = meAs(preset, permissions);
  return { ...m, organization: { ...m.organization, address: '1 Harbor Road', purchaseOrdersEnabled: on, version: 7 }, ...more };
};
const order = {
  ...base, id: 'o1', number: 12, title: 'Spring order', status: 'requested', vendor: ref(SHOP, 'Shop'),
  lines: [
    { id: L1, part: ref(FILTER, 'Air filter'), description: '', quantity: 5, received: 0, unitCostCents: 1250, costCents: 6250 },
    { id: L2, part: null, description: 'Ladder', quantity: 1, received: 0, unitCostCents: 10_000, costCents: 10_000 },
  ],
  taxCents: 50, extras: [{ description: 'Delivery', amountCents: 700 }], totalCents: 17_000, priced: true, dueDate: '2026-12-31', notes: 'Back door', shipTo: 'Dock 2', billTo: 'Office',
  approvers: [], decidedBy: null, decidedAt: null, rejectReason: null, receipts: [], moves: ['approved', 'rejected', 'cancelled'],
};
const part = (id: string, name: string, quantity: number, more = {}) => ({
  ...base, id, name, description: '', code: null, types: [], quantity, needsRestock: true, unitCostCents: 1250, leadTimeDays: null, assets: [], teams: [], vendors: [ref(SHOP, 'Shop')],
  stock: [{ location: ref(HALL, 'Hall'), area: '', quantity, minimum: 3, maximum: 10, needsRestock: true }], ...more,
});
const page = (...items: object[]) => ({ items, total: items.length });
const server = (more = {}) => stubServer({
  'GET /me': me(),
  'GET /purchaseorders': page(order),
  'GET /purchaseorders/o1': order,
  'GET /parts': page(part(FILTER, 'Air filter', 2), part(BELT, 'Belt', 3)),
  'GET /parts/:id': part(FILTER, 'Air filter', 2),
  'GET /vendors': page({ ...base, id: SHOP, name: 'Shop', colour: 'blue', description: '', types: [], contacts: [], locations: [], assets: [], parts: [] }),
  'GET /locations': page({ ...base, id: HALL, name: 'Hall', address: '', code: null, parent: null, path: [], childCount: 0, teams: [], vendors: [] }),
  'GET /workorders/history': { weeks: [] },
  'GET /choices/:kind': { items: [] },
  ...more,
});
const pick = async (user: ReturnType<typeof renderRoutes>['user'], button: HTMLElement, option: RegExp | string) => {
  await user.click(button);
  await user.click(await screen.findByRole('option', { name: option }));
};

test('how many to order fills each place up to its maximum, or else its minimum', () => {
  const at = (quantity: number, minimum: number | null, maximum: number | null) => ({ quantity, minimum, maximum });
  expect(restockQuantity([at(2, 3, 10)])).toBe(8);
  expect(restockQuantity([at(2, 3, 10), at(1.5, 4, null), at(50, 60, 60), at(5, 1, 100)])).toBe(20.5);
  expect(restockQuantity([at(3, 3, null)])).toBe(1);
  expect(restockQuantity([])).toBe(1);
});

test('switched on in the settings, the section appears', async () => {
  let on = false;
  const org = () => ({ ...me('administrator', on).organization, approvalRules: [] });
  const calls = server({ 'GET /me': () => me('administrator', on), 'GET /org': org, 'PATCH /org': () => ((on = true), org()) });
  const { user } = renderRoutes(routes, '/settings/features');
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  expect(within(nav).queryByRole('link', { name: 'Purchase Orders' })).toBeNull();
  await user.click(await screen.findByRole('switch', { name: 'Purchase Orders' }));
  expect(await within(nav).findByRole('link', { name: 'Purchase Orders' })).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ version: 7, purchaseOrdersEnabled: true });
});

test('approval rules are written as amounts and people', async () => {
  const org = { ...me().organization, approvalRules: [{ minCents: 0, maxCents: 5000, approve: 'automatic' }] };
  const calls = server({ 'GET /org': org, 'PATCH /org': org, 'GET /people': page({ ...person, id: SHOP, email: 'pat@example.com' }) });
  const { user } = renderRoutes(routes, '/settings/features');
  const first = await screen.findByRole('group', { name: 'Rule 1' });
  expect(within(first).getByLabelText('Up To')).toHaveValue('50.00');
  await user.click(screen.getByRole('button', { name: 'Add Rule' }));
  const second = screen.getByRole('group', { name: 'Rule 2' });
  await user.type(within(second).getByLabelText('From'), '50.01');
  await pick(user, within(second).getByRole('combobox', { name: 'Approval' }), 'By chosen people');
  await user.click(screen.getByRole('button', { name: 'Save Rules' }));
  expect(await within(second).findByText('Choose at least one person.')).toBeInTheDocument();
  await pick(user, within(second).getByRole('button', { name: 'People' }), /Pat Example/);
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Save Rules' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ version: 7, approvalRules: [{ minCents: 0, maxCents: 5000, approve: 'automatic' }, { minCents: 5001, maxCents: null, approve: { userIds: [SHOP] } }] }));
});

test('while the feature is off there is no section, and its pages say so', async () => {
  const calls = server({ 'GET /me': me('full_user', false) });
  renderRoutes(routes, '/purchaseorders');
  expect(await screen.findByText(/Purchase orders are switched off/)).toBeInTheDocument();
  expect(calls.some((c) => c.path.startsWith('/purchaseorders'))).toBe(false);
});

test('someone who approves by a rule gets the section without the permission', async () => {
  server({ 'GET /me': me('requester', true, undefined, { approvesOrders: true }), 'GET /requests': page() });
  const { unmount } = renderRoutes(routes, '/support');
  expect(await screen.findByRole('link', { name: 'Purchase Orders' })).toBeInTheDocument();
  unmount();
  server({ 'GET /me': me('requester') });
  renderRoutes(routes, '/support');
  await screen.findByRole('link', { name: 'Requests' });
  expect(screen.queryByRole('link', { name: 'Purchase Orders' })).toBeNull();
});

test('an order is made from the parts that need restocking', async () => {
  const calls = server({ 'POST /purchaseorders': order });
  const { user, router } = renderRoutes(routes, `/parts/${FILTER}`);
  await user.click(await screen.findByRole('button', { name: 'Order' }));
  const form = await screen.findByRole('form', { name: 'New Purchase Order' });
  const first = within(form).getByRole('group', { name: 'Item 1' });
  expect(within(first).getByText('Air filter')).toBeInTheDocument();
  expect(within(first).getByLabelText('Quantity')).toHaveValue('8');
  expect(within(first).getByLabelText('Unit Cost')).toHaveValue('12.50');
  expect(within(form).getByText('Shop')).toBeInTheDocument();
  await user.click(within(form).getByRole('button', { name: 'Add Parts to Restock' }));
  // The one that was there already does not come twice.
  const second = await within(form).findByRole('group', { name: 'Item 2' });
  expect(within(second).getByText('Belt')).toBeInTheDocument();
  expect(within(form).queryByRole('group', { name: 'Item 3' })).toBeNull();
  await user.type(within(form).getByLabelText('Tax'), '1.50');
  expect(within(form).getByText('$189.00')).toBeInTheDocument();
  await user.type(within(form).getByLabelText('Title'), 'Spring order');
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/purchaseorders/o1'));
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({
    title: 'Spring order', vendorId: SHOP, taxCents: 150, extras: [],
    lines: [{ partId: FILTER, quantity: 8, unitCostCents: 1250 }, { partId: BELT, quantity: 7, unitCostCents: 1250 }],
  });
});

test('mistakes are shown at the item they are about', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/purchaseorders/create');
  const form = await screen.findByRole('form', { name: 'New Purchase Order' });
  await user.type(within(form).getByLabelText('Title'), 'Order');
  await user.click(within(form).getByRole('button', { name: 'Add Item' }));
  const second = within(form).getByRole('group', { name: 'Item 2' });
  await user.type(within(second).getByLabelText('Description'), 'Rope');
  await user.type(within(second).getByLabelText('Quantity'), 'x');
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  const first = within(form).getByRole('group', { name: 'Item 1' });
  expect(await within(first).findByText('Enter what to order.')).toBeInTheDocument();
  expect(within(second).getByText('Enter a number.')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test('an order is approved as it was shown, or rejected with a reason', async () => {
  const calls = server({ 'POST /purchaseorders/o1/approve': { ...order, status: 'approved', moves: [] }, 'POST /purchaseorders/o1/reject': { ...order, status: 'rejected', moves: [] } });
  const first = renderRoutes(routes, '/purchaseorders/o1');
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByText(/Waiting for approval by an Administrator/)).toBeInTheDocument();
  expect(within(details).getByText('$170.00')).toBeInTheDocument();
  await first.user.click(within(details).getByRole('button', { name: 'Approve' }));
  expect(await screen.findByText('Order approved')).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ version: 4 });
  first.unmount();
  const { user } = renderRoutes(routes, '/purchaseorders/o1');
  await user.click(await screen.findByRole('button', { name: 'Reject' }));
  const dialog = screen.getByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
  expect(await within(dialog).findByText('Enter a reason.')).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('Reason'), 'Too dear');
  await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
  expect(await screen.findByText('Order rejected')).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')[1]!.body).toEqual({ version: 4, reason: 'Too dear' });
});

test('part of an order is received, then the rest', async () => {
  let now: any = { ...order, status: 'approved', moves: ['partially_fulfilled', 'fulfilled', 'cancelled'] };
  let fails = true;
  const calls = server({
    'GET /purchaseorders/o1': () => now,
    'POST /purchaseorders/o1/receive': () => {
      if (fails) return (fails = false), new Fail(422, 'invalid', 'Only 4 are still to come.', { 'lines.0.quantity': 'Only 4 are still to come.' });
      return (now = { ...now, status: 'partially_fulfilled', moves: ['partially_fulfilled', 'fulfilled'], lines: [{ ...order.lines[0], received: 2 }, order.lines[1]], receipts: [{ id: 'r1', by: person, at: '2026-12-16T15:00:00Z', lines: [{ name: 'Air filter', quantity: 2, location: ref(HALL, 'Hall'), unitCostCents: 1300 }] }] });
    },
  });
  const { user } = renderRoutes(routes, '/purchaseorders/o1');
  await user.click(await screen.findByRole('button', { name: 'Receive Items' }));
  const dialog = screen.getByRole('dialog');
  const filters = within(dialog).getByRole('group', { name: 'Air filter' });
  const ladder = within(dialog).getByRole('group', { name: 'Ladder' });
  // Everything is expected, in the only place that has the part.
  expect(within(filters).getByLabelText('Received')).toHaveValue('5');
  expect(await within(filters).findByText('Hall')).toBeInTheDocument();
  expect(within(ladder).queryByText('Location')).toBeNull();
  await user.clear(within(ladder).getByLabelText('Received'));
  const count = within(filters).getByLabelText('Received');
  await user.clear(count);
  await user.type(count, '2');
  const cost = within(filters).getByLabelText('Unit Cost');
  await user.clear(cost);
  await user.type(cost, '13');
  await user.click(within(dialog).getByRole('button', { name: 'Receive' }));
  expect((await within(filters).findAllByText('Only 4 are still to come.')).length).toBeGreaterThan(0);
  await user.click(within(dialog).getByRole('button', { name: 'Receive' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const sent = calls.filter((c) => c.method === 'POST').map((c) => c.body);
  expect(sent[1]).toEqual({ key: sent[0].key, lines: [{ id: L1, quantity: 2, locationId: HALL, unitCostCents: 1300 }] });
  expect(await screen.findByText('2 of 5')).toBeInTheDocument();
  expect(screen.getByText(/2 × Air filter/)).toHaveTextContent('2 × Air filter to Hall');
  await user.click(screen.getByRole('button', { name: 'Receive Items' }));
  expect(within(screen.getByRole('dialog')).getAllByLabelText('Received').map((i) => (i as HTMLInputElement).value)).toEqual(['3', '1']);
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Receive' }));
  await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(3));
  const third = calls.filter((c) => c.method === 'POST')[2]!.body;
  expect(third.key).not.toBe(sent[0].key);
  expect(third.lines).toEqual([{ id: L1, quantity: 3, locationId: HALL }, { id: L2, quantity: 1, locationId: null }]);
});

test('only the moves this person may make are offered, and no amounts without permission', async () => {
  const hidden = { ...order, taxCents: null, totalCents: null, extras: [{ description: 'Delivery', amountCents: null }], lines: order.lines.map((l) => ({ ...l, unitCostCents: null, costCents: null })), moves: [] };
  server({ 'GET /me': me('full_user', true, ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view')), 'GET /purchaseorders/o1': hidden, 'GET /purchaseorders': page(hidden) });
  const { container } = renderRoutes(routes, '/purchaseorders/o1');
  expect(await screen.findByText('Ladder')).toBeInTheDocument();
  for (const name of ['Approve', 'Reject', 'Receive Items', 'Complete']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(container.textContent).not.toContain('$');
  expect(screen.queryByText('Unit Cost')).toBeNull();
});

test('an order can be printed on its own', async () => {
  const print = vi.fn();
  vi.stubGlobal('print', print);
  server();
  const { user } = renderRoutes(routes, '/purchaseorders/o1/print');
  expect(await screen.findByRole('heading', { name: 'Purchase Order #12' })).toBeInTheDocument();
  for (const text of ['Harbor Islamic Center', '1 Harbor Road', 'Shop', 'Dock 2', 'Office', 'Air filter', 'Ladder', 'Delivery', '$170.00', 'Back door', 'Not approved yet']) expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.queryByRole('navigation')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Print' }));
  expect(print).toHaveBeenCalledOnce();
});

test('a vendor shows what was ordered there, and a part which order it came with', async () => {
  const calls = server({
    'GET /vendors/:id': { ...base, id: SHOP, name: 'Shop', colour: 'blue', description: '', types: [], contacts: [], locations: [], assets: [], parts: [] },
    'GET /parts/:id/moves': page({ id: '9', location: ref(HALL, 'Hall'), change: 2, after: 4, reason: 'received', note: '', workOrder: null, purchaseOrder: { id: 'o1', number: 12 }, by: person, at: '2026-12-15T20:40:00Z' }),
  });
  const first = renderRoutes(routes, `/vendors/${SHOP}`);
  expect(await screen.findByRole('link', { name: /#12 Spring order/ })).toHaveAttribute('href', '/purchaseorders/o1');
  expect(JSON.parse(calls.find((c) => c.path === '/purchaseorders')!.query.get('filter')!)).toEqual([{ field: 'vendor', op: 'in', values: [SHOP] }]);
  first.unmount();
  const { user } = renderRoutes(routes, `/parts/${FILTER}`);
  await user.click(await screen.findByRole('tab', { name: 'History' }));
  expect(await screen.findByRole('link', { name: '#12' })).toHaveAttribute('href', '/purchaseorders/o1');
});

test('another part brings its own price, and a price typed before choosing one stays', async () => {
  server({ 'GET /parts/:id': ({ path }: { path: string }) => (path.endsWith(BELT) ? part(BELT, 'Belt', 3, { unitCostCents: 50 }) : part(FILTER, 'Air filter', 2)) });
  const { user } = renderRoutes(routes, '/purchaseorders/create');
  const first = await screen.findByRole('group', { name: 'Item 1' });
  const price = within(first).getByLabelText('Unit Cost');
  await pick(user, within(first).getByRole('button', { name: 'Part' }), /Air filter/);
  await waitFor(() => expect(price).toHaveValue('12.50'));
  await pick(user, within(first).getByRole('button', { name: /^Part/ }), /Belt/);
  await waitFor(() => expect(price).toHaveValue('0.50'));
  await user.click(screen.getByRole('button', { name: 'Add Item' }));
  const second = screen.getByRole('group', { name: 'Item 2' });
  await user.type(within(second).getByLabelText('Unit Cost'), '9');
  await pick(user, within(second).getByRole('button', { name: 'Part' }), /Air filter/);
  await waitFor(() => expect(within(second).getByRole('button', { name: 'Part: Air filter' })).toBeInTheDocument());
  expect(within(second).getByLabelText('Unit Cost')).toHaveValue('9');
});

test('a delivery shows what was paid', async () => {
  const receipts = [{ id: 'r1', by: person, at: '2026-12-16T15:00:00Z', lines: [{ name: 'Air filter', quantity: 2, location: ref(HALL, 'Hall'), unitCostCents: 99_900 }] }];
  server({ 'GET /purchaseorders/o1': { ...order, status: 'partially_fulfilled', moves: [], receipts } });
  renderRoutes(routes, '/purchaseorders/o1');
  expect(await screen.findByText('at $999.00 each')).toBeInTheDocument();
});
