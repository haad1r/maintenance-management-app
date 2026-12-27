import { screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { decode } from '../../src/web/pages/settings/Import';
import { renderRoutes, stubServer } from '../helpers/web';

const clean = { created: 2, updated: 0, unchanged: 0, notes: [], problems: 0, warnings: 0 };
const csv = (text: string | Uint8Array<ArrayBuffer>, name = 'vendors.csv') => new File([text], name, { type: 'text/csv' });

async function choose(user: ReturnType<typeof renderRoutes>['user'], list: RegExp, file: File) {
  await user.click(await screen.findByRole('combobox', { name: 'List' }));
  await user.click(await screen.findByRole('option', { name: list }));
  await user.upload(screen.getByLabelText('CSV file'), file);
}

test('columns are found by their headings, can be changed, and are checked before anything is saved', async () => {
  const calls = stubServer({ 'POST /imports/check': clean, 'POST /imports': clean });
  const { user } = renderRoutes(routes, '/settings/import');
  await choose(user, /Vendors/, csv('Vendor Name,Notes,Mobile\nCafé,Old,555\nPipes,,556\n'));
  expect(await screen.findByText('Café · Pipes')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'Contact Phone' }));
  await user.click(await screen.findByRole('option', { name: 'Mobile' }));
  await user.click(screen.getByRole('button', { name: 'Check File' }));
  expect(await screen.findByText(/Ready to import: 2 new/)).toBeVisible();
  expect(calls.some((c) => c.path === '/imports')).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Import' }));
  expect(await screen.findByText(/Imported: 2 new/)).toBeVisible();
  expect(calls.find((c) => c.path === '/imports')!.body).toEqual({ kind: 'vendors', rows: [['Café', 'Old', '555'], ['Pipes', '', '556']], columns: { name: 0, description: 1, contactPhone: 2 }, dayFirst: false });
  expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
});

test('with a problem it cannot be imported, and the line is named', async () => {
  stubServer({ 'POST /imports/check': { ...clean, created: 0, problems: 1, notes: [{ line: 3, kind: 'problem', text: 'There is no location called Attic.' }] } });
  const { user } = renderRoutes(routes, '/settings/import');
  await choose(user, /Work Orders/, csv('Title;Due Date\nLeak;04/05/2026\nPaint;05/05/2026', 'work.csv'));
  await user.click(await screen.findByRole('radio', { name: /day first/ }));
  await user.click(screen.getByRole('button', { name: 'Check File' }));
  const notes = within(await screen.findByRole('table', { name: 'Notes' }));
  expect(notes.getByRole('cell', { name: '3' })).toBeVisible();
  expect(notes.getByText(/Attic/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
});

test('files that cannot be used say why', async () => {
  stubServer({});
  const { user } = renderRoutes(routes, '/settings/import');
  await choose(user, /Vendors/, csv('Name\n'));
  expect(await screen.findByText(/no rows below/)).toBeVisible();
  const big = csv('Name\nx');
  Object.defineProperty(big, 'size', { value: 26 * 1024 * 1024 });
  await user.upload(screen.getByLabelText('CSV file'), big);
  expect(await screen.findByText(/larger than 25 MB/)).toBeVisible();
  await user.upload(screen.getByLabelText('CSV file'), csv('Phone\n5'));
  expect(await screen.findByText(/Choose a column for Name/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Check File' })).toBeDisabled();
});

test('letters survive however the file was saved', () => {
  expect(decode(new TextEncoder().encode('\uFEFFé').buffer)).toBe('é');
  expect(decode(new Uint8Array([0xe9]).buffer)).toBe('é');
  expect(decode(new Uint8Array([0xff, 0xfe, 0xe9, 0]).buffer)).toBe('é');
  expect(decode(new Uint8Array([0xfe, 0xff, 0, 0xe9]).buffer)).toBe('é');
});
