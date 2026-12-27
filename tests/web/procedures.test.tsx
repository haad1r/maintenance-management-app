import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const field = (id: string, type: string, label: string, more = {}) => ({ id, type, label, showIf: null, description: '', link: '', fileIds: [], required: false, assignees: { people: [], teams: [] }, options: [], scores: {}, ...more });
const sam = { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true };
const procedure = (more = {}) => ({
  id: uuid(1), name: 'Boiler check', description: '', items: [field('a', 'inspection', 'Gauge'), field('b', 'text', 'What is wrong?', { showIf: { field: 'a', is: ['fail'] } })], fieldCount: 2, scoring: false, goal: null, publishedVersion: 2,
  categories: [], inCharge: [], locations: [], assets: [], files: [], people: [], teams: [], createdBy: sam, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 4, ...more,
});
type User = ReturnType<typeof renderRoutes>['user'];
const choose = async (user: User, box: HTMLElement, option: string) => {
  await user.click(box);
  await user.click(await screen.findByRole('option', { name: option }));
};

test('the library groups templates, shows their fields, and keeps drafts apart', async () => {
  const calls = stubServer({
    'GET /procedures': ({ query }: { query: URLSearchParams }) => {
      const draft = query.get('tab') === 'drafts';
      const mine = JSON.parse(query.get('filter')!)[0].op === 'in';
      const items = draft ? [procedure({ id: uuid(3), name: 'Half done', publishedVersion: null })] : mine ? [procedure()] : [procedure({ id: uuid(2), name: 'Roof walk', fieldCount: 1 })];
      return { items, total: 1 };
    },
    [`GET /procedures/${uuid(1)}`]: procedure(),
    [`GET /procedures/${uuid(3)}`]: procedure({ id: uuid(3), name: 'Half done', publishedVersion: null }),
  });
  const { user } = renderRoutes(routes, '/procedures');
  expect(await screen.findByRole('heading', { name: 'Procedure Library' })).toBeInTheDocument();
  expect(within(await screen.findByRole('region', { name: 'My Templates' })).getByRole('link', { name: /Boiler check.*2 fields/ })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'All Procedures' })).getByRole('link', { name: /Roof walk.*1 field$/ })).toBeInTheDocument();
  const details = screen.getByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('heading', { name: 'Boiler check' })).toBeInTheDocument();
  expect(within(details).getByRole('radio', { name: 'Pass' })).toBeDisabled();
  expect(within(details).getByText('Shown when “Gauge” is Fail')).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: 'Drafts' }));
  expect(await within(details).findByRole('heading', { name: 'Half done' })).toBeInTheDocument();
  expect(within(details).queryByRole('button', { name: /Use in New Work Order/ })).toBeNull();
  expect(calls.some((c) => c.query.get('tab') === 'drafts')).toBe(true);
});

test('a procedure is built from each kind of item and published', async () => {
  const calls = stubServer({ 'POST /procedures': procedure(), 'GET /procedures': { items: [], total: 0 }, 'GET /procedures/:id': procedure() });
  const { user, router } = renderRoutes(routes, '/procedures/create');
  await user.type(await screen.findByLabelText('Name'), 'Boiler check');
  const add = screen.getByRole('toolbar', { name: 'Add' });
  await user.click(within(add).getByRole('button', { name: 'Section' }));
  await user.type(screen.getByLabelText('Section Title'), 'Boiler');
  await user.click(within(add).getByRole('button', { name: 'Field' }));
  await user.type(screen.getByLabelText('Field Name'), 'Condition');
  await choose(user, screen.getByRole('combobox', { name: 'Type' }), 'Multiple Choice');
  await user.type(screen.getByLabelText('Option 1'), 'Good');
  await user.type(screen.getByLabelText('Option 2'), 'Bad');
  await user.click(screen.getByRole('checkbox', { name: 'Required' }));
  await user.click(within(add).getByRole('button', { name: 'Field' }));
  await user.type(screen.getByLabelText('Field Name'), 'What is wrong?');
  await choose(user, screen.getByRole('combobox', { name: 'Show Only When' }), 'Condition');
  await user.click(screen.getByRole('checkbox', { name: 'Bad' }));
  await user.click(screen.getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/procedures/${uuid(1)}`));
  const { body } = calls.find((c) => c.method === 'POST')!;
  expect(body).toMatchObject({ name: 'Boiler check', publish: true, items: [
    { type: 'section', label: 'Boiler' },
    { type: 'choice', label: 'Condition', required: true, options: [{ label: 'Good' }, { label: 'Bad' }] },
    { type: 'checkbox', label: 'What is wrong?', showIf: { field: body.items[1].id, is: [body.items[1].options[1].id] } },
  ] });
});

test('publishing opens the first item with a mistake, while a draft may be incomplete', async () => {
  const calls = stubServer({ 'POST /procedures': procedure({ publishedVersion: null }), 'GET /procedures': { items: [], total: 0 }, 'GET /procedures/:id': procedure({ publishedVersion: null }) });
  const { user } = renderRoutes(routes, '/procedures/create');
  await user.type(await screen.findByLabelText('Name'), 'Boiler check');
  const add = screen.getByRole('toolbar', { name: 'Add' });
  await user.click(within(add).getByRole('button', { name: 'Field' }));
  await user.click(within(add).getByRole('button', { name: 'Heading' }));
  await user.type(screen.getByLabelText('Heading Title'), 'After');
  await user.click(screen.getByRole('tab', { name: 'Settings' }));
  await user.click(screen.getByRole('button', { name: 'Publish' }));
  const name = await screen.findByLabelText('Field Name');
  expect(name).toHaveAccessibleDescription('Enter a name for this field.');
  await waitFor(() => expect(name).toHaveFocus());
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Save Draft' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ publish: false, items: [{ label: '' }, { label: 'After' }] }));
});

test('moving a field above the one its condition waits for drops the condition and says so', async () => {
  const calls = stubServer({ 'GET /procedures/:id': procedure(), 'PATCH /procedures/:id': procedure(), 'GET /procedures': { items: [], total: 0 } });
  const { user } = renderRoutes(routes, `/procedures/${uuid(1)}/edit`);
  await user.click(await screen.findByRole('button', { name: /What is wrong\?/ }));
  await user.click(screen.getByRole('button', { name: 'Move up' }));
  expect(await screen.findByText(/“What is wrong\?” no longer has its condition/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Publish Changes' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ version: 4, publish: true, items: [{ id: 'b', showIf: null }, { id: 'a' }] }));
});

test('points are set per answer once scoring is on', async () => {
  const calls = stubServer({ 'GET /procedures/:id': procedure(), 'PATCH /procedures/:id': procedure(), 'GET /procedures': { items: [], total: 0 } });
  const { user } = renderRoutes(routes, `/procedures/${uuid(1)}/edit`);
  await user.click(await screen.findByRole('tab', { name: 'Settings' }));
  await user.click(screen.getByRole('switch', { name: 'Scoring' }));
  await user.type(screen.getByLabelText('Goal (%)'), '80');
  await user.click(screen.getByRole('tab', { name: 'Procedure' }));
  await user.click(screen.getByRole('button', { name: /^Gauge/ }));
  const points = screen.getByLabelText('Points for Pass');
  expect(points).toHaveValue(1);
  await user.type(points, '0');
  await user.click(screen.getByRole('button', { name: 'Publish Changes' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ scoring: true, goal: 80, items: [{ scores: { pass: 10, flag: 0, fail: 0 } }, {}] }));
});

test('leaving with something unsaved asks first', async () => {
  stubServer({ 'GET /procedures': { items: [], total: 0 } });
  const { user, router } = renderRoutes(routes, '/procedures/create');
  await user.type(await screen.findByLabelText('Name'), 'Boiler');
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/procedures'));
});

test('someone who may only look cannot open the editor', async () => {
  stubServer({ 'GET /me': meAs('full_user', ['procedure.view']), 'GET /procedures/:id': procedure({ createdBy: { ...sam, id: 'u2' } }), 'GET /procedures': { items: [], total: 0 } });
  renderRoutes(routes, `/procedures/${uuid(1)}/edit`);
  expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument();
});

test('what is typed while a file uploads is kept', async () => {
  let finish = () => {};
  const file = { id: uuid(9), name: 'guide.pdf', type: 'application/pdf', size: 1, url: '/f', thumbnailUrl: null };
  const calls = stubServer({ 'GET /procedures/:id': procedure(), 'PATCH /procedures/:id': procedure(), 'GET /procedures': { items: [], total: 0 }, 'POST /files': () => new Promise((resolve) => { finish = () => resolve(file); }) });
  const { user } = renderRoutes(routes, `/procedures/${uuid(1)}/edit`);
  await user.click(await screen.findByRole('button', { name: /^Gauge/ }));
  await user.click(screen.getByRole('button', { name: 'More Options' }));
  await user.upload(screen.getByLabelText('Attachments', { selector: 'input' }), new File(['x'], 'guide.pdf'));
  await user.type(screen.getByLabelText('Instructions'), 'Look closely');
  finish();
  expect(await screen.findByRole('button', { name: 'Remove guide.pdf' })).toBeInTheDocument();
  await user.click(await screen.findByRole('button', { name: 'Publish Changes' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body.items[0]).toMatchObject({ description: 'Look closely', fileIds: [uuid(9)] }));
});
