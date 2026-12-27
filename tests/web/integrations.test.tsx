import { screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { meAs, renderRoutes, stubServer } from '../helpers/web';

const K = '11111111-1111-4111-8111-111111111111';
const W = '22222222-2222-4222-8222-222222222222';
const key = { id: K, name: 'Sensor', prefix: 'hic_abcdef', readOnly: true, createdBy: { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true }, createdAt: '2026-12-15T20:40:00Z', lastUsedAt: null, expiresAt: null, expired: false };
const webhook = { id: W, name: 'Office', url: 'https://hooks.example.com/in', events: ['workorder.created'], active: true, secret: 'whsec_private', lastStatus: 'failed', version: 3 };
const page = (...items: object[]) => ({ items, total: items.length });

test('a new key is shown once, and can only read unless asked otherwise', async () => {
  const calls = stubServer({ 'GET /api-keys': page(key), 'POST /api-keys': { key, secret: 'hic_abcdefWHOLE' } });
  const { user } = renderRoutes(routes, '/settings/integrations/keys');
  expect(await screen.findByText('hic_abcdef…')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'New API Key' }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.type(dialog.getByLabelText(/Name/), 'Boiler');
  await user.click(dialog.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('hic_abcdefWHOLE')).toBeVisible();
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ name: 'Boiler', readOnly: true, expiresInDays: null });
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByText('hic_abcdefWHOLE')).toBeNull();
});

test('revoking a key asks first', async () => {
  const calls = stubServer({ 'GET /api-keys': page(key), 'DELETE /api-keys/:id': { ok: true } });
  const { user } = renderRoutes(routes, '/settings/integrations/keys');
  await user.click(await screen.findByRole('button', { name: 'Revoke Sensor' }));
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Revoke' }));
  await vi.waitFor(() => expect(calls.find((c) => c.method === 'DELETE')!.path).toBe(`/api-keys/${K}`));
});

test('a webhook needs an event, and its log says what went wrong', async () => {
  const calls = stubServer({
    'GET /webhooks': page(webhook), 'POST /webhooks': webhook, 'POST /webhooks/:id/deliveries/:delivery/again': { ok: true },
    [`GET /webhooks/${W}/deliveries`]: page({ id: K, event: 'workorder.created', body: '{}', status: 'failed', attempts: 6, nextAt: null, httpStatus: 500, error: 'It answered 500.', createdAt: '2026-12-15T20:40:00Z', finishedAt: '2026-12-16T20:40:00Z' }),
  });
  const { user } = renderRoutes(routes, '/settings/integrations/webhooks');
  await user.click(await screen.findByRole('button', { name: 'New Webhook' }));
  const form = within(await screen.findByRole('dialog'));
  await user.type(form.getByLabelText(/Name/), 'Other');
  await user.type(form.getByLabelText(/Address/), 'https://example.com/in');
  await user.click(form.getByRole('button', { name: 'Create' }));
  expect(await form.findByText('Choose at least one event.')).toBeVisible();
  await user.click(form.getByRole('checkbox', { name: 'Quote approved' }));
  await user.click(form.getByRole('button', { name: 'Create' }));
  await vi.waitFor(() => expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ name: 'Other', url: 'https://example.com/in', events: ['quote.approved'], active: true }));
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await user.click(screen.getByRole('button', { name: 'Actions for Office' }));
  await user.click(await screen.findByRole('menuitem', { name: 'View Log' }));
  expect(await screen.findByText('It answered 500.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Send Again' }));
  await vi.waitFor(() => expect(calls.some((c) => c.path === `/webhooks/${W}/deliveries/${K}/again`)).toBe(true));
});

test('only administrators find them', async () => {
  stubServer({ 'GET /me': meAs('full_user') });
  renderRoutes(routes, '/settings/profile');
  await screen.findByRole('link', { name: 'My Profile' });
  expect(screen.queryByRole('link', { name: 'Integrations' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Import' })).toBeNull();
});
