import { screen, waitFor } from '@testing-library/react';
import { Link, useNavigate } from 'react-router';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { api } from '../../src/web/api';
import { Shell } from '../../src/web/shell/Shell';
import { Input } from '../../src/web/ui/controls';
import { RecordForm } from '../../src/web/ui/form/RecordForm';
import { useRecordForm } from '../../src/web/ui/form/useRecordForm';
import { Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

interface Thing {
  id: string;
  name: string;
  note: string;
  version: number;
}
const schema = z.object({ name: z.string().trim().min(1, 'Enter a name.'), note: z.string() });

function Page({ record, leaveAfter = 0 }: { record?: Thing; leaveAfter?: number }) {
  const navigate = useNavigate();
  const form = useRecordForm({
    start: { name: record?.name ?? '', note: record?.note ?? '' },
    version: record?.version,
    labels: { name: 'Name', note: 'Note' },
    toInput: (v) => v,
    schema,
    save: (body) => api<Thing>(record ? `/things/${record.id}` : '/things', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const t = await api<Thing>(`/things/${record!.id}`);
      return { values: { name: t.name, note: t.note }, version: t.version };
    },
    onSaved: () => void setTimeout(() => void navigate('/done'), leaveAfter),
  });
  return (
    <RecordForm form={form} title="Thing" action={record ? 'Update' : 'Create'} onCancel={() => navigate('/away')}>
      <Input label="Name" value={form.values.name} onChange={(v) => form.set('name', v)} error={form.errors.name} />
      <Input label="Note" value={form.values.note} onChange={(v) => form.set('note', v)} error={form.errors.note} />
      <Link to="/away">Elsewhere</Link>
    </RecordForm>
  );
}
const open = (record?: Thing, leaveAfter = 0) =>
  renderRoutes([{ element: <Shell />, children: [
    { path: '/', element: <Page leaveAfter={leaveAfter} {...(record ? { record } : {})} /> },
    { path: '/away', element: <p>Away</p> },
    { path: '/done', element: <p>Saved it</p> },
  ] }]);
const old: Thing = { id: 'x', name: 'Pump', note: 'old', version: 3 };

test('double-clicking Create sends one request', async () => {
  const calls = stubServer({ 'POST /things': () => new Promise((r) => setTimeout(() => r({ id: 'x' }), 50)) });
  const { user } = open();
  await user.type(await screen.findByLabelText('Name'), 'Pump');
  await user.dblClick(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Saved it')).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
});

test('Create cannot be used again between the answer and the form closing', async () => {
  const calls = stubServer({ 'POST /things': { id: 'x' } });
  const { user } = open(undefined, 300);
  await user.type(await screen.findByLabelText('Name'), 'Pump');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await new Promise((r) => setTimeout(r, 100));
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Saved it')).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
});

test('mistakes are shown beside their fields, whoever notices them', async () => {
  const calls = stubServer({ 'POST /things': () => new Fail(422, 'invalid', 'Please check the highlighted fields.', { note: 'Too rude.' }) });
  const { user } = open();
  await user.click(await screen.findByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Enter a name.')).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveFocus();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  await user.type(screen.getByLabelText('Name'), 'Pump');
  expect(screen.queryByText('Enter a name.')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Too rude.')).toBeInTheDocument();
});

test('when someone else saved first, my text stays and the latest can be merged in', async () => {
  let tries = 0;
  const calls = stubServer({
    'PATCH /things/x': () => (++tries === 1 ? new Fail(409, 'stale', 'Someone else changed this.') : { id: 'x' }),
    'GET /things/x': { id: 'x', name: 'Pump', note: 'their note', version: 7 },
  });
  const { user } = open(old);
  await user.clear(await screen.findByLabelText('Name'));
  await user.type(screen.getByLabelText('Name'), 'Main pump');
  await user.click(screen.getByRole('button', { name: 'Update' }));
  expect(await screen.findByText('Someone else changed this.')).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveValue('Main pump');
  await user.click(screen.getByRole('button', { name: 'Load Latest' }));
  await waitFor(() => expect(screen.getByLabelText('Note')).toHaveValue('their note'));
  expect(screen.getByLabelText('Name')).toHaveValue('Main pump');
  await user.click(screen.getByRole('button', { name: 'Update' }));
  expect(await screen.findByText('Saved it')).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'PATCH').at(-1)!.body).toEqual({ name: 'Main pump', note: 'their note', version: 7 });
});

test('a field we both changed is named, so nothing is overwritten unknowingly', async () => {
  stubServer({ 'PATCH /things/x': () => new Fail(409, 'stale'), 'GET /things/x': { ...old, name: 'Their pump', version: 7 } });
  const { user } = open(old);
  await user.type(await screen.findByLabelText('Name'), ' 2');
  await user.click(screen.getByRole('button', { name: 'Update' }));
  await user.click(await screen.findByRole('button', { name: 'Load Latest' }));
  expect(await screen.findByText(/also changed: Name/i)).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveValue('Pump 2');
});

test('a session that ended is renewed without losing what was typed', async () => {
  let signedIn = true;
  const calls = stubServer({
    'GET /me': meAs('administrator'),
    'POST /things': () => (signedIn ? { id: 'x' } : new Fail(401, 'unauthenticated', 'Please sign in.')),
    'POST /api/auth/sign-in/email': () => ((signedIn = true), {}),
  });
  const { user } = open();
  await user.type(await screen.findByLabelText('Name'), 'Typed before');
  signedIn = false;
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByRole('dialog', { name: 'Sign in again' })).toBeInTheDocument();
  await user.type(screen.getByLabelText('Password'), 'correct horse battery{Enter}');
  expect(await screen.findByText('Saved it')).toBeInTheDocument();
  expect(calls.filter((c) => c.path === '/things').at(-1)!.body).toEqual({ name: 'Typed before', note: '' });
});

test('leaving with unsaved changes asks first; leaving without any does not', async () => {
  stubServer({});
  const first = open();
  await first.user.type(await screen.findByLabelText('Name'), 'x');
  await first.user.click(screen.getByRole('link', { name: 'Elsewhere' }));
  expect(await screen.findByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  await first.user.click(screen.getByRole('button', { name: 'Keep Editing' }));
  expect(screen.getByLabelText('Name')).toHaveValue('x');
  await first.user.click(screen.getByRole('link', { name: 'Elsewhere' }));
  await first.user.click(await screen.findByRole('button', { name: 'Discard' }));
  expect(await screen.findByText('Away')).toBeInTheDocument();
  first.unmount();
  const second = open();
  await second.user.click(await screen.findByRole('link', { name: 'Elsewhere' }));
  expect(await screen.findByText('Away')).toBeInTheDocument();
});
