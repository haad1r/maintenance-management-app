import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { Permission } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { type Call, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = { id: 'u1', name: 'Pat Example', avatarUrl: null, active: true };
const base = { description: '', pictures: [], files: [], createdBy: person, createdAt: '2026-12-01T15:00:00Z', updatedAt: '2026-12-01T15:00:00Z', version: 4 };
const meter = { ...base, id: uuid(1), name: 'Run hours', unit: 'hours', asset: { id: uuid(5), name: 'Boiler', deleted: false }, location: { id: uuid(6), name: 'Hall', deleted: false }, frequency: { every: 2, unit: 'week' }, last: { value: 1204.5, at: '2026-12-15T20:40:00Z' }, nextDue: '2026-12-14', overdue: true };
const reading = (n: number, value: number, at: string, more = {}) => ({ id: uuid(n), value, at, note: '', by: person, workOrder: null, answer: false, ...more });
const asset = { ...base, id: uuid(5), name: 'Boiler', types: [], status: { status: 'online', downtimeType: null, reason: null }, criticality: null, year: null, manufacturer: '', model: '', serialNumber: '', code: null, location: null, parent: null, path: [], childCount: 0, teams: [], vendors: [], parts: [] };
const page = (...items: object[]) => ({ items, total: items.length });
const server = (more = {}) => stubServer({
  'GET /meters': page(meter),
  'GET /meters/:id': meter,
  'GET /meters/:id/readings': page(reading(11, 1204.5, '2026-12-15T20:40:00Z', { note: 'Display was dim' }), reading(12, 1100, '2026-12-01T20:40:00Z', { answer: true, workOrder: { id: uuid(9), number: 7 } })),
  'GET /choices/:kind': { items: ['turns'] },
  'GET /assets': page(asset),
  'GET /assets/:id': asset,
  'GET /locations': page(),
  'GET /workorders/history': { weeks: [] },
  'GET /workorders': page(),
  ...more,
});
const sent = (calls: Call[], method: string) => calls.filter((c) => c.method === method).map((c) => [c.path, c.body]);

test('a meter is created with a place and how often to read it', async () => {
  const calls = server({ 'POST /meters': meter });
  const { user, router } = renderRoutes(routes, '/meters/create');
  await user.type(await screen.findByLabelText('Name'), 'Run hours');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Enter what it measures in.')).toBeInTheDocument();
  await user.type(screen.getByLabelText('Measurement Unit'), 'hours');
  await user.click(within(screen.getByRole('region', { name: 'Details' })).getByRole('button', { name: 'Asset' }));
  await user.click(await screen.findByRole('option', { name: 'Boiler' }));
  expect(screen.getByLabelText('Every')).toBeDisabled();
  await user.click(screen.getByRole('combobox', { name: 'Period' }));
  await user.click(await screen.findByRole('option', { name: 'Weeks' }));
  await user.clear(screen.getByLabelText('Every'));
  await user.type(screen.getByLabelText('Every'), '2');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/meters/${uuid(1)}`));
  expect(sent(calls, 'POST')[0]![1]).toMatchObject({ name: 'Run hours', unit: 'hours', assetId: uuid(5), locationId: null, frequency: { every: 2, unit: 'week' } });
});

test('the details show the last reading, that the next is late, and every reading with its chart', async () => {
  server();
  renderRoutes(routes, `/meters/${uuid(1)}`);
  const details = await screen.findByRole('region', { name: 'Details' });
  expect(await within(details).findByText('1,204.5 hours')).toBeInTheDocument();
  expect(within(details).getByText('Every 2 weeks')).toBeInTheDocument();
  expect(within(details).getByText('Reading Overdue')).toBeInTheDocument();
  expect(await within(details).findByRole('img', { name: /Readings/ })).toBeInTheDocument();
  expect(within(details).getByText('Display was dim')).toBeInTheDocument();
  expect(within(details).getByRole('link', { name: '#7' })).toHaveAttribute('href', `/workorders/${uuid(9)}`);
  // One that answers a procedure is changed there.
  expect(within(details).getAllByRole('button', { name: /^Edit reading/ })).toHaveLength(1);
});

test('a reading is added now, or with the time it was taken', async () => {
  const calls = server({ 'POST /meters/:id/readings': reading(13, 1300, '2026-12-16T15:00:00Z') });
  const { user } = renderRoutes(routes, `/meters/${uuid(1)}`);
  const add = async () => {
    await user.click(await screen.findByRole('button', { name: 'Add Reading' }));
    return screen.findByRole('dialog', { name: 'Add Reading' });
  };
  let dialog = await add();
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('Enter a number.')).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('Reading (hours)'), '1,300.5');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  dialog = await add();
  await user.type(within(dialog).getByLabelText('Reading (hours)'), '1290');
  await user.type(within(dialog).getByLabelText('Taken On'), '2026-12-10');
  await user.type(within(dialog).getByLabelText('Taken On time'), '09:30');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent(calls, 'POST')).toHaveLength(2));
  expect(sent(calls, 'POST').map(([, body]) => body)).toEqual([{ value: 1300.5, note: '' }, { value: 1290, note: '', at: '2026-12-10T14:30:00.000Z' }]);
});

test('a reading is corrected without moving it in time, and can be removed', async () => {
  const calls = server({ 'PATCH /meters/:id/readings/:r': reading(11, 1205, '2026-12-15T20:40:00Z'), 'DELETE /meters/:id/readings/:r': { ok: true } });
  const { user } = renderRoutes(routes, `/meters/${uuid(1)}`);
  await user.click(await screen.findByRole('button', { name: /^Edit reading/ }));
  let dialog = await screen.findByRole('dialog', { name: 'Edit Reading' });
  expect(within(dialog).getByLabelText('Taken On')).toHaveValue('2026-12-15');
  await user.clear(within(dialog).getByLabelText('Reading (hours)'));
  await user.type(within(dialog).getByLabelText('Reading (hours)'), '1205');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent(calls, 'PATCH')).toEqual([[`/meters/${uuid(1)}/readings/${uuid(11)}`, { value: 1205, note: 'Display was dim' }]]));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.click(await screen.findByRole('button', { name: /^Edit reading/ }));
  dialog = await screen.findByRole('dialog', { name: 'Edit Reading' });
  await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(sent(calls, 'DELETE')).toHaveLength(1));
});

test('an asset lists its meters', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, `/assets/${uuid(5)}`);
  await user.click(await screen.findByRole('tab', { name: 'Details' }));
  expect(await screen.findByRole('link', { name: /Run hours.*1,204.5 hours/ })).toHaveAttribute('href', `/meters/${uuid(1)}`);
  expect(JSON.parse(calls.find((c) => c.path === '/meters')!.query.get('filter')!)).toEqual([{ field: 'asset', op: 'in', values: [uuid(5)] }]);
});

test('the Optimize group is there for those who may see meters', async () => {
  server();
  const { unmount } = renderRoutes(routes, '/meters');
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  expect(within(nav).getByRole('button', { name: 'Optimize' })).toBeInTheDocument();
  expect(within(nav).getByRole('link', { name: 'Meters' })).toHaveAttribute('href', '/meters');
  unmount();
  // Whoever sees assets has their reports, but no meters.
  server({ 'GET /me': meAs('full_user', ['asset.view'] as Permission[]) });
  const second = renderRoutes(routes, '/assets');
  const assets = within(await screen.findByRole('navigation', { name: 'Main' }));
  expect(assets.getByRole('button', { name: 'Optimize' })).toBeInTheDocument();
  expect(assets.queryByRole('link', { name: 'Asset Monitoring' })).toBeNull();
  second.unmount();
  server({ 'GET /me': meAs('full_user', ['category.view'] as Permission[]) });
  renderRoutes(routes, '/tags');
  expect(within(await screen.findByRole('navigation', { name: 'Main' })).queryByRole('button', { name: 'Optimize' })).toBeNull();
});
