import { screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const off = { shown: false, required: false };
const on = { shown: true, required: false };
const must = { shown: true, required: true };
const FIELDS = { location: on, asset: off, description: on, contact: must, pictures: on, files: off };
const portal = (more = {}) => ({
  id: uuid(1), name: 'Building requests', welcome: '', enabled: true, fields: FIELDS, location: null, contactEmailOnly: false, emailUpdates: true, supportContact: '', token: 'tok',
  createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 3, ...more,
});
const seen = (more = {}) => ({
  name: 'Building requests', welcome: 'Tell us what is wrong.', organization: 'Harbor Islamic Center', hasLogo: false, fields: FIELDS, contactEmailOnly: false, location: null, emailUpdates: true, supportContact: 'office@example.com', ...more,
});

test('portals are listed with their link, and can be turned off', async () => {
  const calls = stubServer({ 'GET /portals': { items: [portal()], total: 1 }, 'PATCH /portals/:id': portal({ enabled: false, version: 4 }) });
  const { user } = renderRoutes(routes, '/settings/portals');
  const row = await screen.findByRole('row', { name: /Building requests/ });
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await user.click(within(row).getByRole('button', { name: 'Copy Link' }));
  expect(write).toHaveBeenCalledWith('http://localhost:3000/portal/tok');
  await user.click(within(row).getByRole('button', { name: 'QR Code' }));
  expect(await screen.findByRole('img', { name: 'QR code for Building requests' })).toHaveAttribute('src', expect.stringContaining(`/api/v1/portals/${uuid(1)}/qr`));
  await user.click(screen.getByRole('button', { name: 'Close' }));
  await user.click(within(row).getByRole('switch', { name: 'Building requests accepts requests' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ version: 3, enabled: false }));
});

test('people who do not manage portals do not see them', async () => {
  stubServer({ 'GET /me': meAs('full_user') });
  renderRoutes(routes, '/settings/portals');
  expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Request Portals' })).toBeNull();
});

test('the editor shows the form as it will look', async () => {
  const calls = stubServer({
    'POST /portals': portal(),
    'GET /portals': { items: [], total: 0 },
    'GET /locations': { items: [{ id: uuid(9), name: 'Kitchen', path: [], childCount: 0 }], total: 1 },
  });
  const { user } = renderRoutes(routes, '/settings/portals/create');
  const form = await screen.findByRole('form', { name: 'New Portal' });
  const preview = screen.getByRole('region', { name: 'Preview' });
  expect(within(preview).getByLabelText('Request Title')).toBeDisabled();
  expect(within(preview).queryByText('Asset')).toBeNull();
  expect(within(form).getByRole('switch', { name: 'Request Title' })).toBeDisabled();
  await user.click(within(form).getByRole('switch', { name: 'Asset' }));
  expect(within(preview).getByText('Asset')).toBeInTheDocument();
  expect(within(form).getByText(/Anyone with the link can see the names of your locations/)).toBeInTheDocument();
  await user.click(within(form).getByRole('checkbox', { name: 'Description is required' }));
  expect(within(preview).getByText('Description').closest('label')).toHaveTextContent('Description (Required)');

  await user.click(within(form).getByRole('radio', { name: 'Only one location' }));
  await user.type(within(form).getByLabelText('Portal Name'), 'Kitchen requests');
  await user.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(await within(form).findByText('Choose a location.')).toBeInTheDocument();
  await user.click(within(form).getByRole('button', { name: 'Portal location' }));
  await user.click(await screen.findByRole('option', { name: /Kitchen/ }));
  await user.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
    name: 'Kitchen requests', locationId: uuid(9), fields: { ...FIELDS, asset: on, description: must },
  }));
});

test('a stranger fills in the form and hears that it arrived', async () => {
  const calls = stubServer({
    'GET /me': new Fail(401, 'unauthenticated'),
    'GET /public/portals/tok': seen(),
    'GET /public/portals/tok/choices/location': { items: [{ id: uuid(9), name: 'Kitchen', within: 'Main hall' }], total: 1 },
    'POST /public/portals/tok/files': { id: uuid(7), name: 'leak.png' },
    'POST /public/portals/tok/requests': { ok: true },
  });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
  const { user } = renderRoutes(routes, '/portal/tok');
  expect(await screen.findByRole('heading', { name: 'Building requests' })).toBeInTheDocument();
  expect(screen.getByText('Tell us what is wrong.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Submit Request' }));
  expect(await screen.findByText('Enter a title.')).toBeInTheDocument();
  expect(screen.getByText('This is required.')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);

  await user.type(screen.getByLabelText('Request Title'), 'Leak');
  await user.click(screen.getByRole('button', { name: 'Location' }));
  await user.click(await screen.findByRole('option', { name: /Kitchen/ }));
  await user.upload(screen.getByLabelText('Pictures'), new File(['x'], 'leak.png', { type: 'image/png' }));
  expect(await screen.findByRole('img', { name: 'leak.png' })).toHaveAttribute('src', 'blob:x');
  await user.type(screen.getByLabelText('Contact Information'), '555 0100');
  await user.click(screen.getByRole('checkbox', { name: 'Email me about this request' }));
  await user.click(screen.getByRole('button', { name: 'Submit Request' }));
  expect(await screen.findByText('Enter an email address to get updates.')).toBeInTheDocument();
  await user.clear(screen.getByLabelText('Contact Information'));
  await user.type(screen.getByLabelText('Contact Information'), 'ana@example.com');
  await user.click(screen.getByRole('button', { name: 'Submit Request' }));
  expect(await screen.findByRole('heading', { name: 'Your request was sent' })).toBeInTheDocument();
  expect(calls.find((c) => c.path.endsWith('/requests'))?.body).toEqual({
    title: 'Leak', description: '', contact: 'ana@example.com', locationId: uuid(9), assetId: null, pictures: [uuid(7)], files: [], wantsUpdates: true, website: '',
  });
  await user.click(screen.getByRole('button', { name: 'Send Another' }));
  expect(await screen.findByLabelText('Request Title')).toHaveValue('');
});

test('a portal for one place names it instead of asking', async () => {
  stubServer({ 'GET /public/portals/tok': seen({ location: { id: uuid(9), name: 'Kitchen' }, emailUpdates: false }) });
  renderRoutes(routes, '/portal/tok');
  expect(await screen.findByText('Kitchen')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Location/ })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: /Email me/ })).toBeNull();
});

test('a link that no longer works says so without naming anyone', async () => {
  stubServer({ 'GET /public/portals/old': new Fail(404, 'not_found') });
  renderRoutes(routes, '/portal/old');
  expect(await screen.findByText('This link does not work any more. Ask whoever gave it to you for a new one.')).toBeInTheDocument();
});

test('a refusal keeps what was typed', async () => {
  stubServer({ 'GET /public/portals/tok': seen(), 'POST /public/portals/tok/requests': new Fail(429, 'rate_limited', 'Too many attempts. Please wait a while and try again.') });
  const { user } = renderRoutes(routes, '/portal/tok');
  await user.type(await screen.findByLabelText('Request Title'), 'Leak');
  await user.type(screen.getByLabelText('Contact Information'), 'Ana');
  await user.click(screen.getByRole('button', { name: 'Submit Request' }));
  expect(await screen.findByText(/Please wait a while/)).toBeInTheDocument();
  expect(screen.getByLabelText('Request Title')).toHaveValue('Leak');
});
