import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { amountToCents, centsToAmount } from '../../src/shared/money';
import { ROLE_PRESETS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const person = { id: 'u2', name: 'Pat Example', avatarUrl: null, active: true };
const HALL = '11111111-1111-4111-8111-111111111111';
const CLOSET = '22222222-2222-4222-8222-222222222222';
const place = (id: string, name: string) => ({ id, name, deleted: false });
const base = { description: '', pictures: [], files: [], createdBy: person, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 4 };
const location = (id: string, name: string) => ({ ...base, id, name, address: '', code: null, parent: null, path: [], childCount: 0, teams: [], vendors: [] });
const part = {
  ...base, id: 'p1', name: 'Air filter', code: 'FILTER-1', types: ['Consumable'], quantity: 5.5, needsRestock: true, unitCostCents: 129999, leadTimeDays: 5, assets: [place('33333333-3333-4333-8333-333333333333', 'Boiler')], teams: [], vendors: [],
  stock: [
    { location: place(HALL, 'Hall'), area: 'Shelf 2', quantity: 4, minimum: 6, maximum: 10, needsRestock: true },
    { location: place(CLOSET, 'Closet'), area: '', quantity: 1.5, minimum: null, maximum: null, needsRestock: false },
  ],
};
const asset = { ...base, id: 'a1', name: 'Boiler', types: [], status: { status: 'online', downtimeType: null, reason: null }, criticality: null, year: null, manufacturer: '', model: '', serialNumber: '', code: null, location: null, parent: null, path: [], childCount: 0, teams: [], vendors: [], parts: [place('p1', 'Air filter')] };
const page = (...items: object[]) => ({ items, total: items.length });
const server = (more = {}) => stubServer({
  'GET /parts': page(part),
  'GET /parts/p1': part,
  'GET /parts/p1/moves': page(
    { id: '9', location: place(HALL, 'Hall'), change: -2, after: 4, reason: 'used', note: '', by: person, at: '2026-12-15T20:40:00Z' },
    { id: '8', location: place(HALL, 'Hall'), change: 6, after: 6, reason: 'initial', note: 'First count', by: person, at: '2026-12-14T20:40:00Z' },
  ),
  'GET /locations': page(location(HALL, 'Hall'), location(CLOSET, 'Closet')),
  'GET /assets': page(asset),
  'GET /assets/a1': asset,
  'GET /choices/:kind': { items: [] },
  'GET /workorders/history': { weeks: [] },
  'GET /workorders': page(),
  ...more,
});
const pick = async (user: ReturnType<typeof renderRoutes>['user'], button: HTMLElement, option: string) => {
  await user.click(button);
  await user.click(await screen.findByRole('option', { name: option }));
};

test('amounts of money are read and written exactly', () => {
  for (const [text, cents] of [['12.34', 1234], ['1,299.99', 129999], ['$5', 500], ['.5', 50], ['0.29', 29], ['1.10', 110], ['', null]] as const) expect([text, amountToCents(text)]).toEqual([text, cents]);
  expect(amountToCents('abc')).toBeNaN();
  expect(amountToCents('1.2.3')).toBeNaN();
  // A comma may also be meant as the decimal point, so it has to stand where thousands do.
  for (const text of ['12,50', '1,2', '1,2999', ',5', '1,,000', '.', '1.5,000']) expect([text, amountToCents(text)]).toEqual([text, NaN]);
  expect(amountToCents('1,234,567.8')).toBe(123456780);
  // Not rounded without saying so.
  expect(Number.isInteger(amountToCents('1.234'))).toBe(false);
  expect([1234, 50, 0, 129999].map(centsToAmount)).toEqual(['12.34', '0.50', '0.00', '1299.99']);
  expect(centsToAmount(null)).toBe('');
});

test('a part is created with stock at two locations', async () => {
  const calls = server({ 'POST /parts': part });
  const { user, router } = renderRoutes(routes, '/parts/create');
  await user.type(await screen.findByLabelText('Name'), 'Air filter');
  await user.click(screen.getByRole('button', { name: 'Add Location' }));
  await user.click(screen.getByRole('button', { name: 'Add Location' }));
  const rows = screen.getAllByRole('group', { name: /^Location \d$/ });
  expect(rows).toHaveLength(2);
  await pick(user, within(rows[0]!).getByRole('button', { name: 'Location' }), 'Hall');
  await user.type(within(rows[0]!).getByLabelText('Area'), 'Shelf 2');
  await user.type(within(rows[0]!).getByLabelText('Units in Stock'), '4');
  await user.type(within(rows[0]!).getByLabelText('Minimum'), '6');
  await pick(user, within(rows[1]!).getByRole('button', { name: 'Location' }), 'Closet');
  await user.type(within(rows[1]!).getByLabelText('Units in Stock'), '1.5');
  await user.type(screen.getByLabelText('Unit Cost'), '1,299.99');
  await user.type(screen.getByLabelText('Lead Time (Days)'), '5');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/parts/p1'));
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({
    name: 'Air filter', unitCostCents: 129999, leadTimeDays: 5,
    stock: [{ locationId: HALL, area: 'Shelf 2', quantity: 4, minimum: 6, maximum: null }, { locationId: CLOSET, area: '', quantity: 1.5, minimum: null, maximum: null }],
  });
});

test('a mistake is shown at the location it is about', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/parts/create');
  await user.type(await screen.findByLabelText('Name'), 'Air filter');
  await user.click(screen.getByRole('button', { name: 'Add Location' }));
  await user.click(screen.getByRole('button', { name: 'Add Location' }));
  const [first, second] = screen.getAllByRole('group', { name: /^Location \d$/ }) as [HTMLElement, HTMLElement];
  await pick(user, within(first).getByRole('button', { name: 'Location' }), 'Hall');
  await user.type(within(second).getByLabelText('Minimum'), '5');
  await user.type(within(second).getByLabelText('Maximum'), '2');
  await user.type(within(second).getByLabelText('Units in Stock'), 'many');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await within(second).findByText('Choose a location.')).toBeInTheDocument();
  expect(within(second).getByText('Enter a number.')).toBeInTheDocument();
  expect(within(first).queryByText(/Choose|Enter/)).toBeNull();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test('editing shows how many there are but does not send them, and leaves places alone unless they were changed', async () => {
  const calls = server({ 'PATCH /parts/p1': part });
  const { user, router } = renderRoutes(routes, '/parts/p1/edit');
  await user.type(await screen.findByLabelText('Description'), 'For the roof');
  const [first] = screen.getAllByRole('group', { name: /^Location \d$/ }) as [HTMLElement];
  expect(within(first).getByText('4 units')).toBeInTheDocument();
  expect(within(first).queryByLabelText('Units in Stock')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/parts/p1'));
  const sent = calls.find((c) => c.method === 'PATCH')!.body;
  expect(sent).toMatchObject({ description: 'For the roof', version: 4 });
  expect(sent).not.toHaveProperty('stock');
  await screen.findByRole('tab', { name: 'History' });
  await router.navigate('/parts/p1/edit');
  const again = (await screen.findAllByRole('group', { name: /^Location \d$/ }))[0]!;
  await user.clear(within(again).getByLabelText('Minimum'));
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
  expect(calls.findLast((c) => c.method === 'PATCH')!.body.stock[0]).toEqual({ locationId: HALL, area: 'Shelf 2', minimum: null, maximum: 10 });
});

test('the details say what is where, and history says what happened', async () => {
  server();
  const { user } = renderRoutes(routes, '/parts/p1');
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('row', { name: /Hall.*Shelf 2.*4.*6.*10/ })).toBeInTheDocument();
  expect(within(details).getByText('$1,299.99')).toBeInTheDocument();
  expect(within(details).getByText('5 days')).toBeInTheDocument();
  expect(within(details).getByRole('img', { name: 'QR code FILTER-1' })).toBeInTheDocument();
  await user.click(within(details).getByRole('tab', { name: 'History' }));
  const [used, first] = await within(details).findAllByRole('listitem');
  expect(used).toHaveTextContent('Used');
  expect(used).toHaveTextContent('−2');
  expect(used).toHaveTextContent('4 left at Hall');
  expect(first).toHaveTextContent('+6');
  expect(first).toHaveTextContent('First count');
});

test('a count replaces the number on record', async () => {
  const calls = server({ 'POST /parts/p1/adjust': { ok: true } });
  const { user } = renderRoutes(routes, '/parts/p1');
  await user.click(await screen.findByRole('button', { name: 'Adjust stock at Hall' }));
  const dialog = await screen.findByRole('dialog', { name: 'Adjust Stock' });
  expect(within(dialog).getByRole('button', { name: 'Location: Hall' })).toBeInTheDocument();
  expect(within(dialog).getByText('4 on record')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('Enter a number.')).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('Units Counted'), '0');
  await user.type(within(dialog).getByLabelText('Note'), 'All gone');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ locationId: HALL, quantity: 0, note: 'All gone' });
});

test('new stock is added, and parts move between locations, with the reason when they cannot', async () => {
  const calls = server({ 'POST /parts/p1/restock': { ok: true }, 'POST /parts/p1/transfer': new Fail(422, 'invalid', 'Please correct the highlighted fields.', { quantity: 'Only 4 are there.' }) });
  const { user } = renderRoutes(routes, '/parts/p1');
  await user.click(await screen.findByRole('button', { name: 'Restock' }));
  const restock = await screen.findByRole('dialog', { name: 'Restock' });
  await pick(user, within(restock).getByRole('button', { name: /^Location/ }), 'Closet');
  await user.type(within(restock).getByLabelText('Units Added'), '12');
  await user.click(within(restock).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find((c) => c.path === '/parts/p1/restock')?.body).toEqual({ locationId: CLOSET, quantity: 12, note: '' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.click(screen.getByRole('button', { name: 'More actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Transfer' }));
  const transfer = await screen.findByRole('dialog', { name: 'Transfer' });
  await user.click(within(transfer).getByRole('combobox', { name: 'From' }));
  await user.click(await screen.findByRole('option', { name: 'Hall (4)' }));
  await pick(user, within(transfer).getByRole('button', { name: 'To' }), 'Closet');
  await user.type(within(transfer).getByLabelText('Units Moved'), '9');
  await user.click(within(transfer).getByRole('button', { name: 'Save' }));
  expect(await within(transfer).findByText('Only 4 are there.')).toBeInTheDocument();
  expect(calls.find((c) => c.path === '/parts/p1/transfer')!.body).toEqual({ fromId: HALL, toId: CLOSET, quantity: 9, note: '' });
});

test('the list marks what needs restocking and can be narrowed to it', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/parts');
  const list = await screen.findByRole('region', { name: 'Parts' });
  const row = await within(list).findByRole('link', { name: /Air filter/ });
  expect(row).toHaveTextContent('5.5 units in stock');
  expect(row).toHaveTextContent('Needs Restock');
  await user.click(screen.getByRole('button', { name: 'Needs Restock' }));
  await user.click(await screen.findByRole('option', { name: 'Yes' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/parts' && c.query.get('filter') === JSON.stringify([{ field: 'needsRestock', op: 'in', values: ['yes'] }]))).toBe(true));
  expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Parts Inventory' })).toHaveAttribute('href', '/parts');
});

test('an asset shows its parts, and they can be chosen in its form', async () => {
  const calls = server({ 'PATCH /assets/a1': asset });
  const { user, router } = renderRoutes(routes, '/assets/a1');
  await user.click(await screen.findByRole('tab', { name: 'Details' }));
  expect(await screen.findByRole('link', { name: 'Air filter' })).toHaveAttribute('href', '/parts/p1');
  await router.navigate('/assets/a1/edit');
  await user.click(await screen.findByRole('button', { name: 'Remove Air filter' }));
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body.partIds).toEqual([]));
});

test('without the permissions there is no cost, and no changing', async () => {
  server({ 'GET /me': meAs('full_user', ['part.view']), 'GET /parts/p1': { ...part, unitCostCents: null } });
  renderRoutes(routes, '/parts/p1');
  await screen.findByRole('row', { name: /Hall/ });
  for (const name of ['Restock', 'Edit', 'More actions', 'Adjust stock at Hall']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByText('Unit Cost')).toBeNull();
});

test('someone who may not see costs can still change the rest of a part', async () => {
  const calls = server({ 'GET /me': meAs('full_user', ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'cost.view')), 'GET /parts/p1': { ...part, unitCostCents: null }, 'PATCH /parts/p1': part });
  const { user } = renderRoutes(routes, '/parts/p1/edit');
  await user.type(await screen.findByLabelText('Description'), 'x');
  expect(screen.queryByLabelText('Unit Cost')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
  expect(calls.find((c) => c.method === 'PATCH')!.body).not.toHaveProperty('unitCostCents');
});

test('a save that finishes after one has moved on does not pull the page back', async () => {
  let finish = (_: object) => {};
  server({ 'PATCH /parts/p1': () => new Promise<object>((done) => { finish = done; }), 'GET /locations': page() });
  const { user, router } = renderRoutes(routes, '/parts/p1/edit');
  await user.click(await screen.findByRole('button', { name: 'Update' }));
  await user.click(screen.getByRole('link', { name: 'Locations' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/locations'));
  finish(part);
  // It is still said that it was saved.
  expect(await screen.findByText('Part updated')).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/locations');
});
