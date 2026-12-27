import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, test } from 'vitest';
import type { FileRef } from '../../src/shared/contracts/common';
import { FilePicker } from '../../src/web/ui/pickers/FilePicker';
import { RecordPicker } from '../../src/web/ui/pickers/RecordPicker';
import { locationSource, peopleSource, type PickItem, type PickSource } from '../../src/web/ui/pickers/sources';
import { Fail, renderRoutes, stubServer, type Call } from '../helpers/web';

function Demo({ source, start = [], multiple = false }: { source: PickSource; start?: PickItem[]; multiple?: boolean }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <RecordPicker label="Place" source={source} value={value} onChange={setValue} multiple={multiple} />
      <output>{value.map((v) => v.id).join()}</output>
    </>
  );
}
const show = (el: React.ReactElement) => renderRoutes([{ path: '*', element: el }]);

const floor = { id: 'floor', name: 'First Floor', path: [], childCount: 1 };
const kitchen = { id: 'kitchen', name: 'Kitchen', path: [{ id: 'floor', name: 'First Floor', deleted: false }], childCount: 0 };
const places = (c: Call) => {
  const parent = JSON.parse(c.query.get('filter') ?? '[]').find((f: any) => f.field === 'parent');
  const items = c.query.get('q') ? [kitchen] : parent?.op === 'in' ? [kitchen] : [floor];
  return { items, total: items.length };
};

test('a place is found by opening its parent, with the keyboard', async () => {
  stubServer({ 'GET /locations': places });
  const { user } = show(<Demo source={locationSource} />);
  await user.click(screen.getByRole('button', { name: 'Place' }));
  expect(await screen.findByRole('option', { name: /First Floor/ })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: /Kitchen/ })).toBeNull();
  await user.keyboard('{ArrowRight}');
  expect(await screen.findByRole('option', { name: /Kitchen/ })).toBeInTheDocument();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(screen.getByRole('status')).toHaveTextContent('kitchen');
  expect(screen.getByRole('button', { name: 'Place: Kitchen' })).toHaveFocus();
});

test('searching shows where each match is', async () => {
  stubServer({ 'GET /locations': places });
  const { user } = show(<Demo source={locationSource} />);
  await user.click(screen.getByRole('button', { name: 'Place' }));
  await user.type(screen.getByRole('combobox'), 'kit');
  expect(await screen.findByRole('option', { name: /Kitchen.*First Floor/ })).toBeInTheDocument();
});

test('something already chosen still shows after it is deleted, and can be removed', async () => {
  stubServer({ 'GET /locations': places });
  const { user } = show(<Demo source={locationSource} start={[{ id: 'old', name: 'Old Wing', gone: 'deleted' }]} />);
  expect(screen.getByText(/Old Wing/)).toHaveTextContent('Old Wing (deleted)');
  await user.click(screen.getByRole('button', { name: 'Remove Old Wing' }));
  expect(screen.getByRole('status')).toHaveTextContent('');
});

test('people and teams are offered together, active people only', async () => {
  const calls = stubServer({
    'GET /people': { items: [{ id: 'p1', name: 'Pat', email: 'pat@example.com', avatarUrl: null, active: true }], total: 1 },
    'GET /teams': { items: [{ id: 't1', name: 'Grounds', colour: 'green', memberCount: 2 }], total: 1 },
  });
  const { user } = show(<Demo source={peopleSource} multiple />);
  await user.click(screen.getByRole('button', { name: 'Place' }));
  await user.click(await screen.findByRole('option', { name: /Grounds/ }));
  await user.click(screen.getByRole('option', { name: /Pat/ }));
  expect(screen.getByRole('status')).toHaveTextContent('t1,p1');
  expect(JSON.parse(calls.find((c) => c.path === '/people')!.query.get('filter')!)).toEqual([{ field: 'status', op: 'in', values: ['active'] }]);
  await user.click(screen.getByRole('option', { name: /Pat/ }));
  expect(screen.getByRole('status')).toHaveTextContent('t1');
});

test('files upload together, failures are explained, and files can be removed', async () => {
  let n = 0;
  stubServer({
    'POST /files': (c: Call) => {
      const name = (c.body.get('file') as File).name;
      return name === 'bad.exe' ? new Fail(422, 'invalid', 'This kind of file is not allowed.') : { id: `f${++n}`, name, type: 'image/png', size: 3, url: '/x', thumbnailUrl: '/x/t' };
    },
  });
  function Files() {
    const [value, setValue] = useState<FileRef[]>([]);
    return <><FilePicker label="Pictures" kind="pictures" value={value} onChange={setValue} /><output>{value.map((f) => f.name).sort().join()}</output></>;
  }
  const { user } = show(<Files />);
  const file = (name: string) => new File(['abc'], name, { type: 'image/png' });
  fireEvent.drop(screen.getByText('Add or drag pictures'), { dataTransfer: { files: [file('a.png'), file('bad.exe'), file('b.png')], types: ['Files'] } });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('a.png,b.png'));
  expect(await screen.findByText(/bad\.exe.*not allowed/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Remove a.png' }));
  expect(screen.getByRole('status')).toHaveTextContent('b.png');
});
