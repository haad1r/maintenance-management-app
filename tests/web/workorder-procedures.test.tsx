import { screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { type Call, Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = { id: 'u1', name: 'Sam Sample', avatarUrl: null, active: true };
const order = (more = {}) => ({
  id: uuid(1), number: 7, title: 'Look at the roof', description: '', status: 'open', priority: 'none', workType: 'reactive', location: { id: uuid(5), name: 'Roof', deleted: false }, asset: null, assignees: [], teams: [], estimatedMinutes: null,
  dueDate: null, dueTime: null, startDate: null, startTime: null, recurrence: null, next: null, parent: null, subs: [], request: null, overdue: false, unread: false, categories: [], vendors: [], parts: [], partsAvailable: null, pictures: [], files: [],
  correctiveOf: null, procedure: { id: uuid(2), name: 'Roof check', deleted: false, version: 1 },
  createdBy: me, completedAt: null, completedBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 1, ...more,
});
const field = (id: string, type: string, label: string, more = {}) => ({ id, type, label, showIf: null, description: '', link: '', fileIds: [], required: false, assignees: { people: [], teams: [] }, options: [], scores: {}, ...more });
const ITEMS = [
  field('a', 'checkbox', 'Ladder checked'),
  field('c', 'inspection', 'Tiles', { scores: { pass: 1 } }),
  field('d', 'text', 'What broke?', { required: true, showIf: { field: 'c', is: ['fail'] } }),
];
type Given = Record<string, { value: unknown; files: object[]; by: typeof me; at: string }>;
const given = (value: unknown, files: object[] = []) => ({ value, files, by: me, at: '2026-12-15T21:00:00Z' });
const filled = (answers: Given = {}, more = {}) => ({ id: uuid(2), name: 'Roof check', deleted: false, version: 1, items: ITEMS, scoring: false, goal: null, people: [], teams: [], files: [], answers, correctives: [], ...more });

function serve(more: Record<string, object> = {}) {
  return stubServer({
    'GET /workorders/todo': { groups: [{ key: 'x', total: 0, items: [] }] },
    'GET /workorders/:id': order(),
    'GET /workorders/:id/procedure': filled(),
    'PUT /workorders/:id/procedure/answers/:field': ({ body }: Call) => ({ answer: body.value === null ? null : given(body.value) }),
    'GET /workorders/:id/feed': { items: [], total: 0 },
    'POST /workorders/:id/read': { ok: true },
    ...more,
  });
}
const open = () => {
  const view = renderRoutes(routes, `/workorders/${uuid(1)}`);
  return { ...view, form: () => screen.findByRole('region', { name: 'Roof check' }) };
};
const puts = (calls: Call[]) => calls.filter((c) => c.method === 'PUT').map((c) => [c.path.split('/').at(-1), c.body.value]);

test('answers are saved one at a time, and a field appears once its condition is met', async () => {
  const calls = serve();
  const { user, form } = open();
  const box = await form();
  await user.click(await within(box).findByRole('checkbox', { name: 'Ladder checked' }));
  expect(within(box).queryByLabelText('What broke?', { selector: 'textarea' })).toBeNull();
  await user.click(within(box).getByRole('radio', { name: 'Fail' }));
  await user.type(await within(box).findByLabelText('What broke?', { selector: 'textarea' }), 'Two tiles');
  await user.tab();
  await waitFor(() => expect(puts(calls)).toEqual([['a', true], ['c', 'fail'], ['d', 'Two tiles']]));
  expect((await within(box).findAllByText(/Sam Sample, 12\/15\/2026/)).length).toBe(3);
});

test('a meter field shows its unit and takes a number', async () => {
  const meters = [{ id: uuid(8), name: 'Run hours', deleted: false, unit: 'hours' }];
  const calls = serve({ 'GET /workorders/:id/procedure': filled({}, { items: [field('m', 'meter', 'Read the hours', { meterId: uuid(8) })], meters }) });
  const { user, form } = open();
  const box = await form();
  expect(await within(box).findByText('hours')).toBeInTheDocument();
  await user.type(within(box).getByLabelText('Read the hours', { selector: 'input' }), '1,204.5');
  await user.tab();
  await waitFor(() => expect(puts(calls)).toEqual([['m', 1204.5]]));
});

test('an answer that cannot be saved stays, with the reason, and can be taken back', async () => {
  serve({ 'PUT /workorders/:id/procedure/answers/:field': new Fail(422, 'invalid', 'Reopen this work order to change its answers.') });
  const { user, form } = open();
  const box = await form();
  const tick = await within(box).findByRole('checkbox', { name: 'Ladder checked' });
  await user.click(tick);
  expect(await within(box).findByRole('alert')).toHaveTextContent('Not saved. Reopen this work order to change its answers.');
  expect(tick).toBeChecked();
  await user.click(within(box).getByRole('button', { name: 'Undo' }));
  expect(tick).not.toBeChecked();
  expect(within(box).queryByRole('alert')).toBeNull();
});

test('typed words survive a failed save, and the work is not finished without them', async () => {
  let works = false;
  const calls = serve({
    'GET /workorders/:id/procedure': filled({}, { items: [field('n', 'text', 'Notes')] }),
    'PUT /workorders/:id/procedure/answers/:field': ({ body }: Call) => (works ? { answer: given(body.value) } : new Fail(500, 'internal', 'Something went wrong.')),
    'POST /workorders/:id/status': order({ status: 'done' }),
  });
  const { user, form } = open();
  const box = await form();
  await user.type(await within(box).findByRole('textbox', { name: 'Notes' }), 'A long note');
  await user.click(screen.getByRole('radio', { name: 'Done' }));
  expect(await within(box).findByRole('alert')).toHaveTextContent('Not saved.');
  expect(await screen.findByText('Some answers are not saved yet. Try those again first.')).toBeInTheDocument();
  expect(within(box).getByRole('textbox', { name: 'Notes' })).toHaveValue('A long note');
  const finished = () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/status')).length;
  expect(finished()).toBe(0);
  works = true;
  await user.click(within(box).getByRole('button', { name: 'Try Again' }));
  await waitFor(() => expect(within(box).queryByRole('alert')).toBeNull());
  await user.click(screen.getByRole('radio', { name: 'Done' }));
  await waitFor(() => expect(finished()).toBe(1));
  expect(puts(calls)).toEqual([['n', 'A long note'], ['n', 'A long note']]);
});

test('Done waits for the last answer, and when refused jumps to the first missing field', async () => {
  let release = () => {};
  const calls = serve({
    'GET /workorders/:id/procedure': filled({ c: given('fail') }),
    'PUT /workorders/:id/procedure/answers/:field': () => new Promise((resolve) => { release = () => resolve({ answer: given(true) }); }),
    'POST /workorders/:id/status': new Fail(422, 'invalid', 'Fill in “What broke?” first.'),
  });
  const { user, form } = open();
  const box = await form();
  await user.click(await within(box).findByRole('checkbox', { name: 'Ladder checked' }));
  await user.click(screen.getByRole('radio', { name: 'Done' }));
  expect(calls.some((c) => c.path.endsWith('/status'))).toBe(false);
  release();
  expect(await screen.findByText('Fill in “What broke?” first.')).toBeInTheDocument();
  const missing = within(box).getByRole('region', { name: 'What broke?' });
  await waitFor(() => expect(missing).toHaveFocus());
  expect(missing).toHaveTextContent('Fill this in to finish the work.');
});

test('a finished work order shows its answers but does not take new ones', async () => {
  const photo = { id: uuid(8), name: 'roof.jpg', type: 'image/jpeg', size: 10, url: '/f/8', thumbnailUrl: '/f/8/t' };
  serve({ 'GET /workorders/:id': order({ status: 'done' }), 'GET /workorders/:id/procedure': filled({ c: given('fail'), d: given('Two tiles'), p: given([photo.id], [photo]) }, { items: [...ITEMS, field('p', 'files', 'Photos')] }) });
  const box = await open().form();
  expect(await within(box).findByRole('radio', { name: 'Fail' })).toBeDisabled();
  expect(within(box).getByText('Two tiles')).toBeInTheDocument();
  expect(within(box).getByRole('img', { name: 'roof.jpg' })).toBeInTheDocument();
});

test('a failed check offers a corrective work order, which starts filled in and is listed afterwards', async () => {
  const fix = { id: uuid(3), number: 9, title: 'Replace tiles', status: 'open', fieldId: 'c' };
  const calls = serve({ 'GET /workorders/:id/procedure': filled({ c: given('fail') }, { correctives: [fix] }), 'POST /workorders': order({ id: uuid(4) }) });
  const { user, form } = open();
  const tiles = await within(await form()).findByRole('region', { name: 'Tiles' });
  expect(within(tiles).getByRole('link', { name: /#9 Replace tiles/ })).toBeInTheDocument();
  await user.click(within(tiles).getByRole('button', { name: 'Create Corrective Work Order' }));
  expect(await screen.findByLabelText('Title')).toHaveValue('Failed: Tiles');
  expect(screen.getByText(/Corrective work for/)).toHaveTextContent('#7');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/workorders')?.body).toMatchObject({ title: 'Failed: Tiles', locationId: uuid(5), correctiveOf: { workOrderId: uuid(1), fieldId: 'c' } }));
});

test('the score is shown against its goal', async () => {
  serve({ 'GET /workorders/:id/procedure': filled({ c: given('fail') }, { scoring: true, goal: 80 }) });
  const box = await open().form();
  expect(await within(box).findByText(/Score: 0 of 1 \(0%\)/)).toBeInTheDocument();
  expect(within(box).getByText(/below the goal of 80%/)).toBeInTheDocument();
});

test('people who may not change the status only look', async () => {
  serve({ 'GET /me': meAs('full_user', ['workorder.view']) });
  const box = await open().form();
  expect(await within(box).findByRole('checkbox', { name: 'Ladder checked' })).toBeDisabled();
});

test('several files for one answer are all kept', async () => {
  let n = 20;
  const calls = serve({
    'GET /workorders/:id/procedure': filled({}, { items: [field('p', 'files', 'Photos')] }),
    'POST /files': () => ({ id: uuid(++n), name: `${n}.txt`, type: 'text/plain', size: 1, url: '/f', thumbnailUrl: null }),
    'PUT /workorders/:id/procedure/answers/:field': ({ body }: Call) => ({ answer: given(body.value, body.value.map((id: string) => ({ id, name: id, type: 'text/plain', size: 1, url: '/f', thumbnailUrl: null }))) }),
  });
  const { user, form } = open();
  await user.upload(await within(await form()).findByLabelText('Photos', { selector: 'input' }), [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')]);
  await waitFor(() => expect(puts(calls).at(-1)).toEqual(['p', [uuid(21), uuid(22)]]));
});

test('a signature can be typed instead of drawn', async () => {
  const context = { clearRect: vi.fn(), fillText: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['x'], { type: 'image/png' })));
  const calls = serve({
    'GET /workorders/:id/procedure': filled({}, { items: [field('s', 'signature', 'Signed by')] }),
    'POST /files': { id: uuid(30), name: 'signature.png', type: 'image/png', size: 1, url: '/f', thumbnailUrl: '/t' },
  });
  const { user, form } = open();
  const box = await form();
  const save = await within(box).findByRole('button', { name: 'Save Signature' });
  expect(save).toBeDisabled();
  await user.type(within(box).getByLabelText('Or type your name'), 'Sam');
  await user.click(save);
  await waitFor(() => expect(puts(calls)).toEqual([['s', [uuid(30)]]]));
  vi.restoreAllMocks();
});

test('many answers in a row make one line in the feed', async () => {
  const entry = (seq: number, label: string, actor = me) => ({ seq, kind: 'change', verb: 'answered', actor, at: '2026-12-15T21:00:00Z', changes: { field: { from: null, to: label } } });
  const pat = { ...me, id: 'u2', name: 'Pat Example' };
  serve({ 'GET /workorders/:id/feed': { total: 5, items: [entry(5, 'Gutter', pat), entry(4, 'Tiles'), entry(3, 'Tiles'), entry(2, 'Ladder checked'), { ...entry(1, ''), verb: 'created', changes: {} }] } });
  open();
  const feed = await screen.findByRole('list', { name: 'Comments and changes' });
  expect(within(feed).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    expect.stringContaining('created this work order'), expect.stringContaining('filled in 2 fields of the procedure'), expect.stringContaining('Pat Example filled in “Gutter”'),
  ]);
});
