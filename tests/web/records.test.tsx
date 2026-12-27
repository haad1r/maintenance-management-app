import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { meAs, renderRoutes, stubServer } from '../helpers/web';

const person = { id: 'u2', name: 'Pat Example', avatarUrl: null, active: true };
const base = { description: '', pictures: [], files: [], createdBy: person, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 4 };
const location = (id: string, name: string, more = {}) => ({ ...base, id, name, address: '', code: null, parent: null, path: [], childCount: 0, teams: [], vendors: [], ...more });
const floor = location('f1', 'First Floor', { childCount: 2 });
const roof = location('r1', 'Roof');
const asset = { ...base, id: 'a1', name: 'Boiler', types: ['HVAC'], status: { status: 'online', downtimeType: null, reason: null }, criticality: 'critical', year: 2015, manufacturer: 'Acme', model: '', serialNumber: '', code: null, location: { id: 'r1', name: 'Roof', deleted: false }, parent: null, path: [], childCount: 0, teams: [], vendors: [], parts: [] };
const vendor = { ...base, id: 'v1', name: 'Bright Plumbing', colour: 'teal', types: [], contacts: [{ name: 'Lee Test', role: 'Owner', email: 'lee@example.com', phone: '' }], locations: [], assets: [], parts: [] };
const page = (...items: object[]) => ({ items, total: items.length });
const weeks = [{ start: '2026-12-07', created: 3, completed: 1 }, { start: '2026-12-14', created: 0, completed: 2 }];
const work = { id: 'w1', number: 7, title: 'Fix tap', status: 'done', priority: 'high', categories: [], completedBy: person, completedAt: '2026-12-15T20:40:00Z', createdBy: person, createdAt: '2026-12-10T20:40:00Z' };
const server = (more = {}) => stubServer({
  'GET /locations': (c: any) => (String(c.query.get('filter')).includes('"f1"') ? page(location('s1', 'Sub A'), location('s2', 'Sub B')) : page(floor, roof)),
  'GET /locations/f1': floor,
  'GET /locations/r1': roof,
  'GET /assets': page(asset),
  'GET /assets/a1': asset,
  'GET /assets/a1/status': page({ id: 'e1', status: 'offline', downtimeType: 'planned', reason: 'Service', note: 'Back soon', at: '2026-12-15T20:40:00Z', by: person }),
  'GET /vendors': page(vendor),
  'GET /vendors/v1': vendor,
  'GET /categories': page(),
  'GET /workorders/history': { weeks: [] },
  'GET /workorders': page(),
  'GET /choices/:kind': { items: ['Service'] },
  ...more,
});

test('sub-locations are opened from the list and from the details, and a new one starts inside its parent', async () => {
  server();
  const { user, router } = renderRoutes(routes, '/locations/f1');
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('heading', { name: 'First Floor' })).toBeInTheDocument();
  expect(await within(details).findByRole('link', { name: 'Sub A' })).toHaveAttribute('href', '/locations/s1');
  expect(within(details).getByText(/12\/15\/2026, 3:40 PM/)).toBeInTheDocument();
  await user.click(within(screen.getByRole('region', { name: 'Locations' })).getByRole('button', { name: '2 Sub-Locations' }));
  expect(await within(screen.getByRole('region', { name: 'Locations' })).findByRole('link', { name: /Sub B/ })).toBeInTheDocument();
  await user.click(within(details).getByRole('link', { name: 'Create Sub-Location' }));
  expect(await screen.findByRole('button', { name: 'Parent Location: First Floor' })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/locations/create');
});

test('deleting a location with others inside asks what becomes of them', async () => {
  const calls = server({ 'DELETE /locations/f1': { ok: true } });
  const { user } = renderRoutes(routes, '/locations/f1');
  await user.click(await screen.findByRole('button', { name: 'More actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete First Floor?' });
  await user.click(within(dialog).getByRole('radio', { name: /delete/i }));
  await user.click(within(dialog).getByRole('radio', { name: /move/i }));
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')?.body).toEqual({ children: 'reparent' }));
});

test('only people who may change a record are offered it', async () => {
  server({ 'GET /me': meAs('full_user', ['location.view', 'location.edit_own']) });
  renderRoutes(routes, '/locations/f1');
  await screen.findByRole('heading', { name: 'First Floor' });
  for (const name of ['Edit', 'More actions', 'New Location']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Create Sub-Location' })).toBeNull();
  expect(screen.queryByText('Work Order History')).toBeNull();
});

test('people may change what they created themselves', async () => {
  server({ 'GET /me': { ...meAs('full_user', ['location.view', 'location.edit_own']), user: { id: 'u2', name: 'Pat', email: 'p@example.com', image: null } } });
  renderRoutes(routes, '/locations/f1');
  expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
});

test('work order history shows a chart, the same numbers as a table, and the latest orders', async () => {
  server({ 'GET /workorders/history': { weeks }, 'GET /workorders': page(work) });
  const { user } = renderRoutes(routes, '/locations/r1');
  expect(await screen.findByRole('img', { name: /work orders created and completed each week/i })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Chart settings' }));
  await user.click(await screen.findByRole('button', { name: 'Show as Table' }));
  expect(await screen.findByRole('row', { name: '12/07/2026 3 1' })).toBeInTheDocument();
  const row = screen.getByRole('link', { name: /Fix tap/ });
  expect(row).toHaveAttribute('href', '/workorders/w1');
  expect(row).toHaveTextContent('Completed by Pat Example (12/15/2026)');
  expect(row).toHaveTextContent('#7');
  expect(row).toHaveTextContent('High');
});

test('taking an asset offline needs a downtime type, and the history lists past changes', async () => {
  const calls = server({ 'POST /assets/a1/status': asset });
  const { user } = renderRoutes(routes, '/assets/a1');
  await user.click(await screen.findByRole('combobox', { name: 'Status' }));
  await user.click(await screen.findByRole('option', { name: 'Offline' }));
  const dialog = await screen.findByRole('dialog', { name: 'Set to Offline' });
  await user.click(within(dialog).getByRole('button', { name: 'Update Status' }));
  expect(await within(dialog).findByText('Choose planned or unplanned.')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('radio', { name: 'Planned' }));
  await user.type(within(dialog).getByLabelText('Reason'), 'Service');
  await user.click(within(dialog).getByRole('button', { name: 'Update Status' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ status: 'offline', downtimeType: 'planned', reason: 'Service' }));
  await user.click(screen.getByRole('tab', { name: 'History' }));
  expect(await screen.findByText('Back soon')).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: 'Details' }));
  expect(await screen.findByText('Acme')).toBeInTheDocument();
});

test('a vendor’s contacts can be corrected without opening the whole form', async () => {
  const calls = server({ 'PATCH /vendors/v1': vendor });
  const { user } = renderRoutes(routes, '/vendors/v1');
  expect(await screen.findByRole('link', { name: 'lee@example.com' })).toHaveAttribute('href', 'mailto:lee@example.com');
  await user.click(screen.getByRole('button', { name: 'Edit Lee Test' }));
  const dialog = await screen.findByRole('dialog', { name: 'Edit Contact' });
  await user.clear(within(dialog).getByLabelText('Email'));
  await user.type(within(dialog).getByLabelText('Email'), 'nope');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('Enter a valid email address.')).toBeInTheDocument();
  await user.clear(within(dialog).getByLabelText('Email'));
  await user.type(within(dialog).getByLabelText('Phone Number'), '555 0100');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ version: 4, contacts: [{ name: 'Lee Test', role: 'Owner', email: '', phone: '555 0100' }] }));
});

test('an asset is created with typed and suggested types and a generated code', async () => {
  const calls = server({ 'POST /codes': { code: 'ABC1234567' }, 'POST /assets': asset });
  const { user, router } = renderRoutes(routes, '/assets/create');
  await user.type(await screen.findByLabelText('Name'), 'Boiler');
  await user.type(within(screen.getByRole('region', { name: 'Details' })).getByLabelText('Asset Types'), 'HVAC{Enter}Heating');
  await user.type(screen.getByLabelText('Year'), '2015');
  await user.click(screen.getByRole('button', { name: 'Generate Code' }));
  await waitFor(() => expect(screen.getByLabelText('QR Code/Barcode')).toHaveValue('ABC1234567'));
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/assets/a1'));
  expect(calls.find((c) => c.method === 'POST' && c.path === '/assets')!.body).toMatchObject({ name: 'Boiler', types: ['HVAC', 'Heating'], year: 2015, code: 'ABC1234567' });
});

test('a year that is not a number is refused rather than dropped', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/assets/create');
  await user.type(await screen.findByLabelText('Name'), 'Boiler');
  await user.type(screen.getByLabelText('Year'), 'about 2015');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Enter a four-digit year.')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test('a record that is gone says so', async () => {
  server();
  renderRoutes(routes, '/locations/zzz');
  expect(await screen.findByText(/This location is not available/)).toBeInTheDocument();
});
