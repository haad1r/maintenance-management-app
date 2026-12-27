import { screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ROLE_PRESETS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { meAs, renderRoutes, stubServer } from '../helpers/web';

const SHOP = '11111111-1111-4111-8111-111111111111';
const ME = '22222222-2222-4222-8222-222222222222';
const ref = (id: string, name: string) => ({ id, name, deleted: false });
const base = { pictures: [], files: [], createdBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 4 };
const customer = { ...base, id: ME, name: 'Cedar Hall', notes: 'Back door', contacts: [{ name: 'Chris', role: '', email: 'chris@example.com', phone: '' }], locations: [ref(SHOP, 'Shop')], assets: [], portals: [{ id: 'p', name: 'Cedar Hall', token: 'tok', enabled: true }] };
const shop = { ...base, id: SHOP, name: 'Shop', address: '', description: '', code: null, parent: null, path: [], childCount: 0, teams: [], vendors: [], customer: ref(ME, 'Cedar Hall') };
const page = (...items: object[]) => ({ items, total: items.length });
const server = (more = {}) => stubServer({
  'GET /customers': page(customer), [`GET /customers/${ME}`]: customer, 'GET /locations': page(shop), 'GET /assets': page(), 'GET /choices/:kind': { items: [] },
  'GET /workorders/history': { weeks: [] }, 'GET /workorders': page(), ...more,
});

test('a customer needs a location, which can be made along with it', async () => {
  const calls = server({ 'POST /customers': customer });
  const { user } = renderRoutes(routes, '/customers/create');
  await user.type(await screen.findByLabelText('Name'), 'Cedar Hall');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Customers must have at least one location.')).toBeVisible();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  await user.click(screen.getByRole('checkbox', { name: /new location with/ }));
  await user.click(screen.getByRole('checkbox', { name: /public request portal/ }));
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByRole('heading', { name: 'Cedar Hall' })).toBeVisible();
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ name: 'Cedar Hall', newLocation: true, portal: true, locationIds: [] });
});

test('someone who manages neither portals nor locations is not offered to make them', async () => {
  server({ 'GET /me': { ...meAs('full_user'), permissions: ROLE_PRESETS.full_user.permissions.filter((p) => p !== 'location.create') } });
  renderRoutes(routes, '/customers/create');
  await screen.findByLabelText('Name');
  expect(screen.queryByRole('checkbox')).toBeNull();
});

test('new work shows whose it is as soon as the location says so, until someone chooses', async () => {
  const calls = server({ 'POST /workorders': { id: 'w', number: 1 } });
  const { user } = renderRoutes(routes, '/workorders/create');
  await user.type(await screen.findByLabelText('Title'), 'Leak');
  const form = within(screen.getByRole('form', { name: 'New Work Order' }));
  await user.click(form.getByRole('button', { name: 'Location' }));
  await user.click(await screen.findByRole('option', { name: 'Shop' }));
  expect(await screen.findByText('Cedar Hall')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Remove Cedar Hall' }));
  expect(screen.queryByText('Cedar Hall')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ locationId: SHOP, customerId: null });
});

test('the customer’s page leads to their places and their portal', async () => {
  server();
  renderRoutes(routes, `/customers/${ME}`);
  expect(await screen.findByRole('link', { name: 'Shop' })).toHaveAttribute('href', `/locations/${SHOP}`);
  expect(screen.getByRole('link', { name: 'Cedar Hall' })).toHaveAttribute('href', '/portal/tok');
  expect(screen.getByText('Back door')).toBeVisible();
});
