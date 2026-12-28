import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ROLE_PRESETS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { deviceName } from '../../src/web/pages/settings/device';
import { type Call, meAs, renderRoutes, stubServer } from '../helpers/web';

const ROLE = '7b0c2f6e-3a51-4c8e-9d27-5f1e8a6b4c02';
const roles = [
  { id: ROLE, name: 'Full User', description: 'Works.', preset: 'full_user', permissions: ROLE_PRESETS.full_user.permissions, userCount: 1, version: 1 },
  { id: '2d9e4a1b-6c73-4f05-8b1a-9e3c7d5f0a14', name: 'Boss', description: '', preset: 'administrator', permissions: ROLE_PRESETS.administrator.permissions, userCount: 1, version: 1 },
];
const person = (id: string, name: string, more = {}) => ({
  id, name, email: `${id}@example.com`, avatarUrl: null, active: true, status: 'active', role: { id: ROLE, name: 'Full User' }, teams: [], visibility: null, schedulable: true, lastVisitAt: null, version: 1, ...more,
});
const invite = { id: 'i1', email: 'new@example.com', role: { id: ROLE, name: 'Full User' }, expiresAt: '2026-12-30T00:00:00Z', expired: false };
const serve = (more: Record<string, unknown> = {}) =>
  stubServer({
    'GET /people': { items: [person('p1', 'Pat Example', { lastVisitAt: new Date().toISOString() })], total: 1 },
    'GET /people/invites': { items: [invite], total: 1 },
    'GET /roles': { items: roles, total: 2 },
    ...more,
  });

test('members and invited people are listed together', async () => {
  const calls = serve({ 'POST /people/invites/i1/resend': { ok: true } });
  const { user } = renderRoutes(routes, '/users');
  expect(await screen.findByRole('row', { name: /Pat Example/ })).toHaveTextContent('Today');
  const row = await screen.findByRole('row', { name: /new@example.com/ });
  expect(row).toHaveTextContent('Didn’t join yet');
  expect(within(row).queryByRole('link')).toBeNull();
  await user.click(within(row).getByRole('button', { name: 'Resend Invite' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/people/invites/i1/resend')).toBe(true));
});

test('several people are invited at once, and a bad address is named', async () => {
  const calls = serve({ 'POST /people/invites': { items: [], total: 2 } });
  const { user } = renderRoutes(routes, '/users');
  await user.click(await screen.findByRole('button', { name: 'Invite Users' }));
  const dialog = await screen.findByRole('dialog');
  const box = within(dialog).getByLabelText('Email addresses');
  await user.type(box, 'One@example.com, nonsense');
  await user.click(within(dialog).getByRole('button', { name: 'Invite' }));
  expect(await within(dialog).findByText('nonsense: Enter a valid email address.')).toBeInTheDocument();
  expect(within(dialog).getByText('Choose a role.')).toBeInTheDocument();
  await user.clear(box);
  await user.type(box, 'One@example.com two@example.com');
  await user.click(within(dialog).getByRole('combobox', { name: 'Role' }));
  await user.click(await screen.findByRole('option', { name: 'Full User' }));
  await user.click(within(dialog).getByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ emails: ['one@example.com', 'two@example.com'], roleId: ROLE, teamIds: [] }));
});

test('a new role starts from a Full User, and hiding records takes their other permissions too', async () => {
  const calls = serve({ 'POST /roles': (c: Call) => ({ ...roles[0], ...c.body, id: 'r9', preset: null }) });
  const { user } = renderRoutes(routes, '/settings/teammates/roles/create');
  const form = await screen.findByRole('form', { name: 'New Role' });
  await user.type(within(form).getByLabelText('Name'), 'Viewer');
  await user.click(within(form).getByRole('checkbox', { name: 'Assets: View' }));
  for (const action of ['Create', 'Edit own', 'Edit any', 'Delete own', 'Delete any']) expect(within(form).getByRole('checkbox', { name: `Assets: ${action}` })).not.toBeChecked();
  await user.click(within(form).getByRole('checkbox', { name: 'Assets: Edit own' }));
  expect(within(form).getByRole('checkbox', { name: 'Assets: View' })).toBeChecked();
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
  const { permissions } = calls.find((c) => c.method === 'POST')!.body;
  expect(permissions.filter((p: string) => p.startsWith('asset.')).sort()).toEqual(['asset.edit_own', 'asset.view']);
  expect(permissions).not.toContain('org.manage');
});

test('people who cannot manage others only see the list', async () => {
  const calls = serve({ 'GET /me': meAs('full_user') });
  renderRoutes(routes, '/users');
  await screen.findByRole('row', { name: /Pat Example/ });
  expect(screen.queryByRole('button', { name: 'Invite Users' })).toBeNull();
  expect(calls.some((c) => c.path === '/people/invites')).toBe(false);
});

test('someone who sees teams but not people lands on the teams', async () => {
  serve({ 'GET /me': meAs('full_user', ['team.view']), 'GET /teams': { items: [], total: 0 } });
  renderRoutes(routes, '/users');
  expect(await screen.findByText('No teams yet.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Users' })).toBeNull();
});

test('devices get readable names', () => {
  expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36')).toBe('Chrome on Windows');
  expect(deviceName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0')).toBe('Edge on Windows');
  expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1 Version/17.0 Mobile Safari/604.1')).toBe('Safari on iPhone');
  expect(deviceName('')).toBe('Unknown device');
});

test('someone who may edit a team but not its members sees who is in it', async () => {
  const id = '5c1d7e2a-8b94-4f36-a0c5-6e9f2d3b7a18';
  const member = { id: 'u7', name: 'Pat Example', avatarUrl: null, active: true, isAdmin: true };
  serve({
    'GET /me': meAs('full_user'),
    [`GET /teams/${id}`]: { id, name: 'Grounds', description: '', colour: 'blue', createdBy: 'u7', version: 1, members: [member], memberCount: 1 },
  });
  renderRoutes(routes, `/teams/${id}/edit`);
  expect(await screen.findByText('Pat Example')).toBeInTheDocument();
  expect(screen.getByText('Only an Administrator or a team administrator can change who is in this team.')).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Members' })).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

test('someone brought over without a password is sent a sign-in email, one or all at once', async () => {
  const calls = serve({
    'GET /people': { items: [person('p2', 'Sam Brought', { signedUp: false }), person('p1', 'Pat Example', { signedUp: true, lastVisitAt: new Date().toISOString() })], total: 2 },
    'POST /people/sign-in-emails': (c: Call) => ({ sent: c.body.ids ? 1 : 3 }),
  });
  const { user } = renderRoutes(routes, '/users');
  const row = await screen.findByRole('row', { name: /Sam Brought/ });
  expect(row).toHaveTextContent('No password yet');
  await user.click(within(row).getByRole('button', { name: 'Actions for Sam Brought' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Send Sign-in Email' }));
  expect(await screen.findByText('Sign-in email sent to Sam Brought')).toBeInTheDocument();
  expect(calls.find((c) => c.path === '/people/sign-in-emails')?.body).toEqual({ ids: ['p2'] });
  await user.click(within(await screen.findByRole('row', { name: /Pat Example/ })).getByRole('button', { name: 'Actions for Pat Example' }));
  expect(screen.queryByRole('menuitem', { name: 'Send Sign-in Email' })).toBeNull();
  await user.keyboard('{Escape}');

  await user.click(screen.getByRole('button', { name: 'Send Sign-in Emails' }));
  const dialog = await screen.findByRole('dialog', { name: 'Send sign-in emails?' });
  await user.click(within(dialog).getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Sign-in emails sent to 3 people')).toBeInTheDocument();
  expect(calls.filter((c) => c.path === '/people/sign-in-emails').at(-1)?.body).toEqual({});
});

test('while emails are failing, a bar says why on every page, and sending says the emails are not out yet', async () => {
  const problem = { error: 'The email account refused the sign-in. Check SMTP_USER and SMTP_PASSWORD.', count: 2 };
  serve({
    'GET /people': { items: [person('p2', 'Sam Brought', { signedUp: false })], total: 1 },
    'POST /people/sign-in-emails': { sent: 1 },
    'GET /emails/problem': { problem },
  });
  const { user } = renderRoutes(routes, '/users');
  const bar = await screen.findByRole('alert', { name: '' });
  expect(bar).toHaveTextContent('Emails are not being sent. 2 are waiting. The email account refused the sign-in.');
  expect(within(bar).getByRole('link', { name: 'Open Email Log' })).toHaveAttribute('href', '/settings/emails');
  await user.click(screen.getByRole('button', { name: 'Send Sign-in Emails' }));
  await user.click(within(await screen.findByRole('dialog', { name: 'Send sign-in emails?' })).getByRole('button', { name: 'Send' }));
  expect(await screen.findByText(/^Not sent yet: emails are failing\. The email account refused the sign-in/)).toBeInTheDocument();
  expect(screen.queryByText('Sign-in emails sent to 1 person')).toBeNull();
});
