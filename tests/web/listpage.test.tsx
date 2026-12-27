import { screen, waitFor, within } from '@testing-library/react';
import { MapPin } from 'lucide-react';
import { useParams } from 'react-router';
import { expect, test } from 'vitest';
import { Shell } from '../../src/web/shell/Shell';
import { ListPage, type ListConfig } from '../../src/web/ui/listpage/ListPage';
import { choices, locationSource } from '../../src/web/ui/pickers/sources';
import { renderRoutes, stubServer, type Call } from '../helpers/web';

interface Thing {
  id: string;
  name: string;
  colour: string;
}
const ROOF = '11111111-1111-4111-8111-111111111111';
const config: ListConfig<Thing> = {
  title: 'Things',
  noun: 'things',
  path: '/things',
  resource: 'things',
  icon: MapPin,
  savedPage: 'locations',
  create: { label: 'New Thing', needs: 'location.create' },
  filters: [
    { field: 'colour', label: 'Colour', icon: MapPin, shown: true, source: choices([{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }]) },
    { field: 'location', label: 'Location', icon: MapPin, source: locationSource },
    { field: 'dueDate', label: 'Due Date', icon: MapPin, kind: 'date' },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created' }],
  row: (t) => <span>{t.name}</span>,
  columns: [
    { key: 'name', label: 'Name', sort: 'name', render: (t) => t.name },
    { key: 'colour', label: 'Colour', render: (t) => t.colour },
  ],
};
const Detail = () => <p>Detail of {useParams().id}</p>;
const routes = [{
  element: <Shell />,
  children: [{ path: '/things', element: <ListPage config={config} />, children: [{ path: ':id', element: <Detail /> }] }],
}];
const all: Thing[] = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, name: `Thing ${i}`, colour: i % 2 ? 'red' : 'blue' }));
const serve = (c: Call) => {
  const [offset, limit] = [Number(c.query.get('offset')), Number(c.query.get('limit'))];
  return { items: all.slice(offset, offset + limit), total: all.length };
};
const server = (extra = {}) => stubServer({ 'GET /things': serve, 'GET /saved-filters': { items: [], total: 0 }, [`GET /locations/${ROOF}`]: { id: ROOF, name: 'Roof', path: [], childCount: 0 }, ...extra });
const lastList = (calls: Call[]) => calls.filter((c) => c.path === '/things').at(-1)!.query;
const filterOf = (q: URLSearchParams) => JSON.parse(q.get('filter') ?? '[]');
const withFilter = (f: object[], rest = '') => `/things?filter=${encodeURIComponent(JSON.stringify(f))}${rest}`;

test('opening a saved address restores search, filters, sort and view', async () => {
  const calls = server();
  renderRoutes(routes, withFilter([{ field: 'location', op: 'in', values: [ROOF] }], '&q=pump&sort=createdAt:desc&view=table'));
  expect(await screen.findByRole('table')).toBeInTheDocument();
  expect(screen.getByRole('searchbox')).toHaveValue('pump');
  expect(await screen.findByRole('button', { name: 'Location: Roof' })).toBeInTheDocument();
  const q = lastList(calls);
  expect(q.get('q')).toBe('pump');
  expect(q.get('sort')).toBe('createdAt:desc');
  expect(filterOf(q)).toEqual([{ field: 'location', op: 'in', values: [ROOF] }]);
});

test('a filter is chosen and cleared from its chip, in the address and the results', async () => {
  const calls = server();
  const { user, router } = renderRoutes(routes, '/things');
  await user.click(await screen.findByRole('button', { name: 'Colour' }));
  await user.click(await screen.findByRole('option', { name: 'Red' }));
  await waitFor(() => expect(filterOf(lastList(calls))).toEqual([{ field: 'colour', op: 'in', values: ['red'] }]));
  expect(router.state.location.search).toContain('colour');
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Clear Colour' }));
  await waitFor(() => expect(router.state.location.search).not.toContain('colour'));
  expect(screen.getByRole('button', { name: 'Colour' })).toBeInTheDocument();
});

test('Add Filter offers the rest, and dates keep up with today', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/things');
  await user.click(await screen.findByRole('button', { name: 'Add Filter' }));
  await user.type(screen.getByRole('combobox', { name: 'Find a filter' }), 'due');
  expect(screen.queryByRole('option', { name: 'Location' })).toBeNull();
  await user.click(screen.getByRole('option', { name: 'Due Date' }));
  await user.click(await screen.findByRole('button', { name: 'Next 7 Days' }));
  await waitFor(() => expect(filterOf(lastList(calls))).toEqual([{ field: 'dueDate', op: 'between', values: ['today', 'today+7'] }]));
  expect(screen.getByRole('button', { name: 'Due Date: Next 7 Days' })).toBeInTheDocument();
});

test('a broken address is ignored instead of breaking the page', async () => {
  server();
  renderRoutes(routes, '/things?filter=%7Bnope&view=odd&limit=-5');
  expect(await screen.findByText('Thing 0')).toBeInTheDocument();
});

test('typing in search waits for a pause, then asks once', async () => {
  const calls = server();
  const { user } = renderRoutes(routes, '/things');
  await screen.findByText('Thing 0');
  await user.type(screen.getByRole('searchbox'), 'boiler');
  await waitFor(() => expect(lastList(calls).get('q')).toBe('boiler'));
  expect(calls.filter((c) => c.path === '/things' && c.query.get('q')).length).toBe(1);
});

test('opening a row keeps the filters, and more rows load on request', async () => {
  server();
  const { user, router } = renderRoutes(routes, '/things?sort=createdAt:desc');
  await user.click(await screen.findByText('Thing 3'));
  expect(await screen.findByText('Detail of t3')).toBeInTheDocument();
  expect(router.state.location.search).toBe('?sort=createdAt:desc');
  expect(screen.queryByText('Thing 29')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Load More' }));
  expect(await screen.findByText('Thing 29')).toBeInTheDocument();
});

test('the table pages, sorts by its headings and remembers hidden columns', async () => {
  const calls = server();
  const first = renderRoutes(routes, '/things?view=table');
  const { user } = first;
  expect(await screen.findByText('Showing 1 - 25 of 30 things')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Page 2' }));
  expect(await screen.findByText('Showing 26 - 30 of 30 things')).toBeInTheDocument();
  await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'Name' }));
  await waitFor(() => expect(lastList(calls).get('sort')).toBe('name:desc'));
  expect(lastList(calls).get('offset')).toBe('0');
  await user.click(screen.getByRole('button', { name: 'Choose columns' }));
  await user.click(await screen.findByRole('checkbox', { name: 'Colour' }));
  expect(screen.queryByRole('columnheader', { name: 'Colour' })).toBeNull();
  first.unmount();
  server();
  renderRoutes(routes, '/things?view=table');
  await screen.findByRole('table');
  expect(screen.queryByRole('columnheader', { name: 'Colour' })).toBeNull();
});

test('filters can be saved under a name and used again', async () => {
  const saved = { id: 's1', name: 'Red ones', page: 'locations', filters: [{ field: 'colour', op: 'in', values: ['red'] }], sort: null };
  const calls = server({ 'GET /saved-filters': { items: [saved], total: 1 }, 'POST /saved-filters': saved });
  const { user } = renderRoutes(routes, '/things');
  await user.click(await screen.findByRole('button', { name: 'My Filters' }));
  await user.click(await screen.findByRole('button', { name: 'Red ones' }));
  await waitFor(() => expect(filterOf(lastList(calls))).toEqual(saved.filters));
  await user.click(screen.getByRole('button', { name: 'My Filters' }));
  await user.type(await screen.findByLabelText('Name'), 'Mine');
  await user.click(screen.getByRole('button', { name: 'Save Current Filters' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ name: 'Mine', page: 'locations', filters: saved.filters }));
});
