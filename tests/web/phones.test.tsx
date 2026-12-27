import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { Fail, meAs, renderRoutes, sendLive, stubServer } from '../helpers/web';

const id = '00000000-0000-4000-8000-000000000001';
const narrow = () => vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
beforeEach(narrow);

test('a phone has a bar at the bottom, and everything else behind More', async () => {
  stubServer({ 'GET /conversations/unread-count': { count: 3 } });
  const { user, router } = renderRoutes(routes, '/support');
  const bar = await screen.findByRole('navigation', { name: 'Main' });
  expect(within(bar).getAllByRole('link').map((l) => l.textContent)).toEqual(['Work Orders', 'Requests', expect.stringContaining('Messages'), 'More']);
  expect(screen.queryByRole('button', { name: 'Collapse sidebar' })).toBeNull();
  await user.click(within(bar).getByRole('link', { name: /More/ }));
  expect(router.state.location.pathname).toBe('/more');
  const all = await screen.findByRole('navigation', { name: 'All sections' });
  expect(within(all).getByRole('link', { name: 'Vendors' })).toHaveAttribute('href', '/vendors');
  expect(screen.getByRole('link', { name: /Settings/ })).toHaveAttribute('href', '/settings');
});

test('someone who may do little sees only that on a phone', async () => {
  stubServer({ 'GET /me': meAs('requester') });
  renderRoutes(routes, '/support');
  const bar = await screen.findByRole('navigation', { name: 'Main' });
  expect(within(bar).queryByRole('link', { name: 'Work Orders' })).toBeNull();
});

test('a code that is typed leads to what it belongs to', async () => {
  stubServer({ 'GET /codes/lookup': { type: 'asset', id, name: 'Boiler', location: { id, name: 'Basement' } } });
  const { user } = renderRoutes(routes, '/scan');
  await user.type(await screen.findByRole('textbox', { name: 'Or type the code' }), 'AST-1');
  await user.click(screen.getByRole('button', { name: 'Use Code' }));
  const found = await screen.findByRole('region', { name: 'Found' });
  expect(found).toHaveTextContent('Boiler');
  expect(found).toHaveTextContent('Asset, Basement');
  expect(within(found).getByRole('button', { name: 'New Work Order' })).toBeInTheDocument();
});

test('a code from elsewhere is never opened', async () => {
  stubServer({});
  const { user, router } = renderRoutes(routes, '/scan');
  await user.type(await screen.findByRole('textbox', { name: 'Or type the code' }), 'https://elsewhere.example.com/x');
  await user.click(screen.getByRole('button', { name: 'Use Code' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('another website, elsewhere.example.com');
  expect(router.state.location.pathname).toBe('/scan');
});

const org = { ...meAs('administrator').organization, version: 1, colour: null, emailFooter: '', idleMinutes: null };
test('the colour, the words below emails and signing out are set in one place', async () => {
  const calls = stubServer({ 'GET /org': org, 'PATCH /org': { ...org, version: 2 } });
  const { user } = renderRoutes(routes, '/settings/customizations');
  await user.click(await screen.findByRole('button', { name: 'Green' }));
  await user.type(screen.getByRole('textbox', { name: 'Text below every email' }), 'Call the office');
  expect(screen.getByRole('img', { name: 'What an email looks like' })).toHaveTextContent('Call the office');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ version: 1, colour: '#157c4d', emailFooter: 'Call the office', idleMinutes: null }));
});

test('a colour that white words cannot be read on is refused', async () => {
  const calls = stubServer({ 'GET /org': org });
  const { user } = renderRoutes(routes, '/settings/customizations');
  const box = await screen.findByRole('textbox', { name: 'Or enter a colour' });
  await user.clear(box);
  await user.type(box, '#ffff00');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText(/White text cannot be read/)).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

test('the organization’s colour is used, and taken away again', async () => {
  const me = meAs('administrator');
  stubServer({ 'GET /me': { ...me, organization: { ...me.organization, colour: '#157c4d' } } });
  const view = renderRoutes(routes, '/support');
  await screen.findByRole('navigation', { name: 'Main' });
  await waitFor(() => expect(document.documentElement.style.cssText).toContain('#157c4d'));
  act(() => view.unmount());
  expect(document.documentElement.style.cssText).not.toContain('#157c4d');
});

test('the email log says what happened, and sends again what failed', async () => {
  const row = (n: number, more: object) => ({ id: String(n), to: `p${n}@example.com`, subject: 'Hello', text: 'Words', status: 'sent', attempts: 1, nextAt: null, error: '', createdAt: '2026-12-15T15:00:00Z', sentAt: '2026-12-15T15:01:00Z', ...more });
  const calls = stubServer({ 'GET /emails': { items: [row(1, {}), row(2, { status: 'failed', error: 'No such user', sentAt: null })], total: 2, sending: true }, 'POST /emails/:id/again': { ok: true } });
  const { user } = renderRoutes(routes, '/settings/emails');
  expect(await screen.findByText('No such user')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /Send Again/ })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: /Send Again/ }));
  await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/emails/2/again')).toBe(true));
});

test('what someone else saves does not wipe out what is being typed', async () => {
  let now = org;
  stubServer({ 'GET /org': () => now });
  const { user } = renderRoutes(routes, '/settings/customizations');
  const box = await screen.findByRole('textbox', { name: 'Text below every email' });
  await user.type(box, 'Call the office');
  now = { ...org, version: 2, name: 'Renamed Center' };
  act(() => sendLive({ type: 'updated', subjectType: 'organization' }));
  expect(await screen.findAllByText('Renamed Center')).not.toHaveLength(0);
  expect(screen.getByRole('textbox', { name: 'Text below every email' })).toHaveValue('Call the office');
});

test('on a shared computer, being signed out hides the page until someone signs in', async () => {
  const me = meAs('administrator');
  let ended = false;
  stubServer({ 'GET /me': { ...me, organization: { ...me.organization, idleMinutes: 15 } }, 'GET /org': () => (ended ? new Fail(401, 'unauthenticated', 'Please sign in.') : org), 'PATCH /org': () => new Fail(401, 'unauthenticated', 'Please sign in.') });
  const { user } = renderRoutes(routes, '/settings/customizations');
  await user.type(await screen.findByRole('textbox', { name: 'Text below every email' }), 'x');
  ended = true;
  await user.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'Sign in again' });
  expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('dialog', { name: 'Sign in again' })).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Sign in as someone else' })).toBeInTheDocument();
});
