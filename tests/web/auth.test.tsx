import { screen, waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { Fail, renderRoutes, stubServer } from '../helpers/web';

const signedOut = { 'GET /me': () => new Fail(401, 'unauthenticated') };

test('a failed sign-in shows the server’s message and keeps the email', async () => {
  stubServer({ ...signedOut, 'POST /api/auth/sign-in/email': () => new Fail(401, 'unauthenticated', 'Invalid email or password') });
  const { user } = renderRoutes(routes, '/signin');
  await user.type(screen.getByLabelText('Email'), 'sam@example.com');
  await user.type(screen.getByLabelText('Password'), 'wrong password');
  await user.click(screen.getByRole('button', { name: 'Sign In' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com');
});

test('signing in never sends someone to another website', async () => {
  stubServer({ 'POST /api/auth/sign-in/email': {} });
  const { user, router } = renderRoutes(routes, '/signin?next=//evil.example/x');
  await user.type(screen.getByLabelText('Email'), 'sam@example.com');
  await user.type(screen.getByLabelText('Password'), 'correct horse battery{Enter}');
  await waitFor(() => expect(router.state.location.pathname).not.toBe('/signin'));
  expect(router.state.location.pathname).not.toContain('evil');
});

test('forgot password gives the same answer for everyone', async () => {
  const calls = stubServer({ ...signedOut, 'POST /api/auth/request-password-reset': {} });
  const { user } = renderRoutes(routes, '/forgot-password');
  await user.type(screen.getByLabelText('Email'), 'who@example.com{Enter}');
  expect(await screen.findByRole('status')).toHaveTextContent(/if .* has an account/i);
  expect(calls.at(-1)!.body).toEqual({ email: 'who@example.com' });
});

test('setting a password checks both entries match', async () => {
  const calls = stubServer({ ...signedOut, 'POST /api/auth/reset-password': {} });
  const { user } = renderRoutes(routes, '/set-password?token=abc');
  await user.type(screen.getByLabelText('New password'), 'correct horse battery');
  await user.type(screen.getByLabelText('Repeat password'), 'something else');
  await user.click(screen.getByRole('button', { name: 'Save Password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/match/);
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  await user.clear(screen.getByLabelText('Repeat password'));
  await user.type(screen.getByLabelText('Repeat password'), 'correct horse battery');
  await user.click(screen.getByRole('button', { name: 'Save Password' }));
  expect(await screen.findByRole('button', { name: 'Sign In' })).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ token: 'abc', newPassword: 'correct horse battery' });
});

test('an invitation asks new people for a name and password, and others for neither', async () => {
  const answer = { organization: 'Harbor Islamic Center', email: 'new@example.com', hasAccount: false };
  const calls = stubServer({ ...signedOut, 'GET /invites/:t': answer, 'POST /invites/:t/accept': {}, 'POST /api/auth/sign-in/email': {} });
  const { user, unmount } = renderRoutes(routes, '/invite/tok');
  expect(await screen.findByText(/Harbor Islamic Center/)).toBeInTheDocument();
  await user.type(screen.getByLabelText('Your name'), 'Nia New');
  await user.type(screen.getByLabelText('Choose a password'), 'correct horse battery');
  await user.click(screen.getByRole('button', { name: 'Join' }));
  await waitFor(() => expect(calls.find((c) => c.path.endsWith('/accept'))?.body).toEqual({ name: 'Nia New', password: 'correct horse battery' }));
  unmount();
  stubServer({ ...signedOut, 'GET /invites/:t': { ...answer, hasAccount: true } });
  renderRoutes(routes, '/invite/tok');
  expect(await screen.findByRole('button', { name: 'Join' })).toBeInTheDocument();
  expect(screen.queryByLabelText('Choose a password')).toBeNull();
});

test('an expired invitation says so', async () => {
  stubServer({ ...signedOut, 'GET /invites/:t': () => new Fail(404, 'not_found', 'This invitation has expired or was already used.') });
  renderRoutes(routes, '/invite/tok');
  expect(await screen.findByText(/has expired/)).toBeInTheDocument();
});
