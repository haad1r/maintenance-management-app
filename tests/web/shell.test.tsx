import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { Fail, meAs, renderRoutes, sendLive, stubServer } from '../helpers/web';

const nav = () => screen.findByRole('navigation', { name: 'Main' });
const links = async () => within(await nav()).getAllByRole('link').map((l) => l.textContent);

test('an Administrator sees every section built so far, in order', async () => {
  stubServer({});
  const { user } = renderRoutes(routes, '/support');
  expect(await links()).toEqual(['Work Orders', 'Requests', 'Quotes', 'Messages', 'Automations', 'Assets', 'Parts Inventory', 'Maintenance Plans', 'Categories', 'Locations', 'Teams / Users', 'Vendors', 'Customers', 'Scan']);
  await user.click(screen.getByRole('button', { name: 'Library' }));
  expect(await links()).toEqual(['Work Orders', 'Requests', 'Quotes', 'Messages', 'Automations', 'Assets', 'Parts Inventory', 'Maintenance Plans', 'Work Orders', 'Procedures', 'Categories', 'Locations', 'Teams / Users', 'Vendors', 'Customers', 'Scan']);
});

test('a custom role sees only what it may view, and a Requester only requests', async () => {
  stubServer({ 'GET /me': meAs('full_user', ['asset.view']) });
  const { unmount } = renderRoutes(routes, '/support');
  expect(await links()).toEqual(['Assets', 'Scan']);
  unmount();
  stubServer({ 'GET /me': meAs('requester') });
  renderRoutes(routes, '/support');
  expect(await links()).toEqual(['Requests']);
});

test('the open section is marked, and a group can be folded away', async () => {
  stubServer({ 'GET /assets': { items: [], total: 0 } });
  const { user } = renderRoutes(routes, '/assets');
  expect(within(await nav()).getByRole('link', { name: 'Assets' })).toHaveAttribute('aria-current', 'page');
  await user.click(screen.getByRole('button', { name: 'Manage' }));
  expect(await links()).toEqual(['Work Orders', 'Requests', 'Quotes', 'Messages', 'Automations']);
});

test('the sidebar can be collapsed and stays that way', async () => {
  stubServer({});
  const first = renderRoutes(routes, '/support');
  await first.user.click(await screen.findByRole('button', { name: 'Collapse sidebar' }));
  first.unmount();
  stubServer({});
  renderRoutes(routes, '/support');
  expect(await screen.findByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
});

test('the unread badge refreshes when a live change arrives', async () => {
  let count = 2;
  stubServer({ 'GET /workorders/unread-count': () => ({ count }) });
  renderRoutes(routes, '/support');
  expect(await screen.findByLabelText('2 unread')).toBeInTheDocument();
  count = 3;
  sendLive({ type: 'commented', subjectType: 'workorder', subjectId: 'x' });
  expect(await screen.findByLabelText('3 unread')).toBeInTheDocument();
});

test('someone not signed in goes to sign in and comes back afterwards', async () => {
  let signedIn = false;
  stubServer({
    'GET /me': () => (signedIn ? meAs('administrator') : new Fail(401, 'unauthenticated')),
    'POST /api/auth/sign-in/email': () => ((signedIn = true), {}),
  });
  const { user, router } = renderRoutes(routes, '/support?x=1');
  await user.type(await screen.findByLabelText('Email'), 'sam@example.com');
  await user.type(screen.getByLabelText('Password'), 'correct horse battery{Enter}');
  await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/support?x=1'));
  expect(await nav()).toBeInTheDocument();
});
