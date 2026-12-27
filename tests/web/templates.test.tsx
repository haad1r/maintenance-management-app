import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ALL_PERMISSIONS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { type Call, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sam = { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true };
const ref = (n: number, name: string, deleted = false) => ({ id: uuid(n), name, deleted });
const template = (more = {}) => ({
  id: uuid(1), name: 'Change the filter', description: 'Use a G4 filter', estimatedMinutes: 30, workType: 'preventive', priority: 'low', procedure: ref(2, 'Filter steps'), location: ref(3, 'Boiler room'), asset: ref(4, 'Old boiler', true),
  assignees: [], teams: [], categories: [], vendors: [], parts: [], relevantTeams: [], pictures: [], files: [], hidden: ['description', 'vendors', 'asset'], required: ['location', 'categories', 'asset'],
  createdBy: sam, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1, ...more,
});
const saved = { id: uuid(9), number: 9, title: 'x' };
function serve(more: Record<string, object> = {}) {
  return stubServer({
    'GET /templates': { items: [template()], total: 1 },
    'GET /templates/:id': template(),
    'POST /templates': template(),
    'GET /workorders/todo': { groups: [{ key: 'all_open', total: 0, items: [] }] },
    'GET /categories': { items: [{ id: uuid(6), name: 'Heating', colour: 'red', icon: 'tag' }], total: 1 },
    'POST /workorders': saved,
    ...more,
  });
}
const posted = (calls: Call[]) => calls.find((c) => c.method === 'POST')?.body;

test('templates are in the library, with what they fill in, hide and ask for', async () => {
  serve();
  renderRoutes(routes, '/workorderblueprints');
  expect(await screen.findByRole('heading', { name: 'Work Order Templates', level: 1 })).toBeInTheDocument();
  const details = screen.getByRole('region', { name: 'Details' });
  expect(await within(details).findByRole('heading', { name: 'Change the filter' })).toBeInTheDocument();
  expect(within(details).getByText('Filter steps')).toBeInTheDocument();
  expect(within(details).getByText('Description, Asset, Vendors')).toBeInTheDocument();
  expect(within(details).getByText('Location, Asset, Categories')).toBeInTheDocument();
  const menu = screen.getByRole('navigation', { name: 'Main' });
  expect(within(menu).getAllByRole('link', { name: 'Work Orders' }).map((l) => l.getAttribute('href'))).toEqual(['/workorders', '/workorderblueprints']);
  expect(within(menu).getByRole('link', { name: 'Procedures' })).toBeInTheDocument();
});

test('the library opens at procedures for those who cannot see templates', async () => {
  localStorage.setItem('hic:sidebar-collapsed', 'true');
  serve({ 'GET /me': meAs('full_user', ALL_PERMISSIONS.filter((p) => !p.startsWith('template.'))) });
  renderRoutes(routes, '/support');
  expect(await screen.findByRole('link', { name: 'Library' })).toHaveAttribute('href', '/procedures');
});

test('a template is written in two steps, with fields hidden and required', async () => {
  const calls = serve();
  const { user, router } = renderRoutes(routes, '/workorderblueprints/create');
  await user.type(await screen.findByLabelText('Title'), 'Change the filter');
  const row = (name: string) => screen.getByRole('group', { name });
  await user.type(within(row('Description')).getByRole('textbox'), 'Use a G4 filter');
  await user.click(within(row('Description')).getByRole('button', { name: 'Hide Description' }));
  await user.click(within(row('Location')).getByRole('checkbox', { name: 'Required Field' }));
  expect(within(row('Work Type')).queryByRole('checkbox', { name: 'Required Field' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('button', { name: /Relevant Teams/ })).toBeInTheDocument();
  expect(posted(calls)).toBeUndefined();
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/workorderblueprints/${uuid(1)}`));
  expect(posted(calls)).toMatchObject({ name: 'Change the filter', description: 'Use a G4 filter', hidden: ['description'], required: ['location'], relevantTeamIds: [] });
});

test('a hidden field that is required but empty is pointed out where it is', async () => {
  const calls = serve();
  const { user } = renderRoutes(routes, '/workorderblueprints/create');
  await user.type(await screen.findByLabelText('Title'), 'x');
  const row = () => screen.getByRole('group', { name: 'Location' });
  await user.click(within(row()).getByRole('checkbox', { name: 'Required Field' }));
  await user.click(within(row()).getByRole('button', { name: 'Hide Location' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(await within(row()).findByText('This is required, so fill it in here or show it.')).toBeInTheDocument();
  expect(posted(calls)).toBeUndefined();
});

async function choose(user: ReturnType<typeof renderRoutes>['user']) {
  const dialog = await screen.findByRole('dialog', { name: 'Choose a Template' });
  await waitFor(() => expect(within(dialog).getByRole('combobox')).toHaveFocus());
  await user.click(await within(dialog).findByRole('option', { name: /Change the filter/ }));
}

test('a new work order from a template is filled in, hides fields and asks for others', async () => {
  const calls = serve();
  const { user } = renderRoutes(routes, '/workorders');
  await user.click(await screen.findByRole('button', { name: 'More ways to create' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Use a Template' }));
  await choose(user);
  const form = await screen.findByRole('form', { name: 'New Work Order' });
  expect(within(form).getByLabelText('Title')).toHaveValue('Change the filter');
  expect(within(form).getByRole('button', { name: 'Location: Boiler room' })).toBeInTheDocument();
  expect(within(form).queryByLabelText('Description')).toBeNull();
  expect(within(form).queryByRole('button', { name: /^Vendors/ })).toBeNull();
  // Its asset was deleted since, and one is required: it has to be chosen here.
  expect(within(form).getByRole('button', { name: 'Asset' })).toBeInTheDocument();
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  expect(await within(form).findAllByText('Required')).toHaveLength(2);
  expect(posted(calls)).toBeUndefined();
  await user.click(within(form).getByRole('button', { name: 'Categories' }));
  await user.click(await screen.findByRole('option', { name: 'Heating' }));
  expect(within(form).getAllByText('Required')).toHaveLength(1);
});

test('a missing priority is shown by moving to it', async () => {
  serve({ 'GET /templates/:id': template({ required: ['priority'], priority: 'none' }) });
  const { user } = renderRoutes(routes, `/workorderblueprints/${uuid(1)}`);
  await user.click(await screen.findByRole('button', { name: 'Use in New Work Order' }));
  await user.click(await screen.findByRole('button', { name: 'Create' }));
  const choices = await screen.findByRole('radiogroup', { name: 'Priority' });
  await waitFor(() => expect(choices).toContainElement(document.activeElement as HTMLElement));
  expect(choices).toBeInvalid();
});

test('what is hidden is still saved, with the template', async () => {
  const calls = serve({ 'GET /templates/:id': template({ required: [] }) });
  const { user } = renderRoutes(routes, `/workorderblueprints/${uuid(1)}`);
  await user.click(await screen.findByRole('button', { name: 'Use in New Work Order' }));
  await user.click(await screen.findByRole('button', { name: 'Create' }));
  await waitFor(() => expect(posted(calls)).toMatchObject({ title: 'Change the filter', description: 'Use a G4 filter', templateId: uuid(1), estimatedMinutes: 30, workType: 'preventive', priority: 'low', procedureId: uuid(2), locationId: uuid(3), assetId: null }));
});

test('approving a request with a template keeps what the requester wrote', async () => {
  const request = {
    id: uuid(7), number: 12, title: 'Cold room', description: 'It is freezing', status: 'pending', priority: 'none', location: ref(8, 'Hall'), asset: null, pictures: [], files: [], contact: '', portal: null, workOrder: null, answers: [],
    createdBy: sam, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1, declineReason: '', decidedBy: null, decidedAt: null,
  };
  const calls = serve({ 'GET /requests': { items: [request], total: 1 }, 'GET /requests/:id': request, 'GET /requests/:id/feed': { items: [], total: 0 }, 'GET /templates/:id': template({ required: [] }) });
  const { user } = renderRoutes(routes, `/requests/${uuid(7)}`);
  await user.click(await screen.findByRole('button', { name: 'More ways to create' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Use a Template' }));
  await choose(user);
  const form = await screen.findByRole('form', { name: 'New Work Order' });
  expect(within(form).getByLabelText('Title')).toHaveValue('Cold room');
  // Hidden by the template, but the requester wrote something in it.
  expect(within(form).getByLabelText('Description')).toHaveValue('It is freezing');
  await user.click(within(form).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(posted(calls)).toMatchObject({ title: 'Cold room', description: 'It is freezing', locationId: uuid(8), priority: 'low', procedureId: uuid(2), requestId: uuid(7), templateId: uuid(1) }));
});
