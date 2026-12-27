import { expect, test } from 'vitest';
import { checkItems, fieldsOf, isAnswer, type Item, missingFields, placeInside, procedureItems, scoreOf, shownItems } from '../../src/shared/procedure';

const items = (...list: object[]): Item[] => procedureItems.parse(list.map((i) => ({ label: 'Label', ...('type' in i && i.type === 'procedure' ? { procedureId: null } : {}), ...i })));
const ids = (list: Item[]) => list.map((i) => i.id);

const chain = items(
  { id: 'leak', type: 'yes_no' },
  { id: 'where', type: 'choice', required: true, options: [{ id: 'roof', label: 'Roof' }, { id: 'wall', label: 'Wall' }], showIf: { field: 'leak', is: ['yes'] } },
  { id: 'photo', type: 'files', required: true, showIf: { field: 'where', is: ['roof'] } },
);

test('a condition shows a field, and what waits for a hidden field is hidden too', () => {
  expect(ids(shownItems(chain, {}))).toEqual(['leak']);
  expect(ids(shownItems(chain, { leak: 'yes' }))).toEqual(['leak', 'where']);
  expect(ids(shownItems(chain, { leak: 'yes', where: 'roof' }))).toEqual(['leak', 'where', 'photo']);
  // The earlier answer to "where" is still there, but no longer counts.
  expect(ids(shownItems(chain, { leak: 'no', where: 'roof' }))).toEqual(['leak']);
});

test('hidden fields never block; shown ones that are required or assigned do', () => {
  expect(missingFields(chain, { leak: 'no' })).toEqual([]);
  expect(ids(missingFields(chain, { leak: 'yes', where: 'roof' }))).toEqual(['photo']);
  const person = crypto.randomUUID();
  const list = items({ id: 'a', type: 'checkbox', required: true }, { id: 'b', type: 'text', assignees: { people: [person], teams: [] } }, { id: 'c', type: 'number', required: true }, { id: 'd', type: 'text' });
  expect(ids(missingFields(list, {}))).toEqual(['a', 'b', 'c']);
  expect(ids(missingFields(list, { a: false, b: '', c: 0 }))).toEqual(['a', 'b']);
});

test('an unticked box can be waited for, and a list matches any of its answers', () => {
  const list = items(
    { id: 'ok', type: 'checkbox' },
    { id: 'why', type: 'text', showIf: { field: 'ok', is: ['false'] } },
    { id: 'tools', type: 'checklist', options: [{ id: 'saw', label: 'Saw' }, { id: 'tape', label: 'Tape' }] },
    { id: 'gloves', type: 'checkbox', showIf: { field: 'tools', is: ['saw'] } },
  );
  expect(ids(shownItems(list, {}))).toEqual(['ok', 'why', 'tools']);
  expect(ids(shownItems(list, { ok: true, tools: ['tape', 'saw'] }))).toEqual(['ok', 'tools', 'gloves']);
});

test('a section hides everything up to the next one', () => {
  const list = items({ id: 'q', type: 'checkbox' }, { id: 's1', type: 'section', showIf: { field: 'q', is: ['true'] } }, { id: 'in', type: 'text', required: true }, { id: 'h', type: 'heading' }, { id: 's2', type: 'section' }, { id: 'out', type: 'text' });
  expect(ids(shownItems(list, {}))).toEqual(['q', 's2', 'out']);
  expect(missingFields(list, {})).toEqual([]);
  expect(shownItems(list, { q: true })).toHaveLength(6);
});

test('a nested procedure keeps its own conditions and sections, and can be there twice', () => {
  const inner = items({ id: 'q', type: 'checkbox' }, { id: 's', type: 'section', showIf: { field: 'q', is: ['true'] } }, { id: 'x', type: 'text' });
  const outer: Item[] = [...items({ id: 'q', type: 'checkbox' }, { id: 'one', type: 'procedure', showIf: { field: 'q', is: ['true'] } }), ...placeInside('one', inner), ...items({ id: 'two', type: 'procedure' }), ...placeInside('two', inner), ...items({ id: 'end', type: 'text' })];
  expect(ids(shownItems(outer, { 'one.q': true }))).toEqual(['q', 'two', 'two.q', 'end']);
  expect(ids(shownItems(outer, { q: true, 'two.q': true }))).toEqual(['q', 'one', 'one.q', 'two', 'two.q', 'two.s', 'two.x', 'end']);
  // Nested twice over.
  const deep = [...items({ id: 'top', type: 'procedure' }), ...placeInside('top', outer)];
  expect(ids(shownItems(deep, { 'top.q': true, 'top.one.q': true }))).toContain('top.one.x');
  expect(ids(shownItems(deep, { 'top.one.q': true }))).not.toContain('top.one.x');
});

test('points are counted over what is shown', () => {
  const list = items(
    { id: 'box', type: 'checkbox', scores: { true: 2 } },
    { id: 'one', type: 'choice', options: [{ id: 'good', label: 'Good' }, { id: 'bad', label: 'Bad' }], scores: { good: 5, bad: 1 } },
    { id: 'many', type: 'checklist', options: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }], scores: { x: 1, y: 2 } },
    { id: 'check', type: 'inspection', scores: { pass: 10 }, showIf: { field: 'box', is: ['true'] } },
    { id: 'text', type: 'text', scores: { pass: 10 } },
  );
  expect(scoreOf(list, {})).toEqual({ earned: 0, possible: 10, percent: 0, complete: false });
  expect(scoreOf(list, { box: true, one: 'good', many: ['y'], check: 'fail' })).toEqual({ earned: 9, possible: 20, percent: 45, complete: true });
  expect(scoreOf(items({ id: 'a', type: 'checkbox' }), { a: true })).toBeNull();
});

test('answers must fit their field', () => {
  const list = items(...(['checkbox', 'text', 'number', 'amount', 'inspection', 'yes_no', 'files', 'signature', 'date'].map((type) => ({ id: type, type }))), { id: 'choice', type: 'choice', options: [{ id: 'a', label: 'A' }] }, { id: 'checklist', type: 'checklist', options: [{ id: 'a', label: 'A' }] });
  const field = (id: string) => fieldsOf(list).find((f) => f.id === id)!;
  const file = crypto.randomUUID();
  const good = { checkbox: true, text: 'x', number: -1.5, amount: 1250, inspection: 'flag', yes_no: 'na', files: [file], signature: [file], date: '2026-02-28', choice: 'a', checklist: ['a'] };
  const bad = { checkbox: 'true', text: 5, number: '5', amount: 12.5, inspection: 'ok', yes_no: true, files: ['x'], signature: [file, crypto.randomUUID()], date: '2026-02-30', choice: 'b', checklist: ['a', 'a'] };
  for (const [id, answer] of Object.entries(good)) expect([id, isAnswer(field(id), answer), isAnswer(field(id), null)]).toEqual([id, true, true]);
  for (const [id, answer] of Object.entries(bad)) expect([id, isAnswer(field(id), answer)]).toEqual([id, false]);
});

test('says what keeps a procedure from being published', () => {
  expect(checkItems([])).toHaveProperty('items');
  expect(checkItems(items({ id: 'h', type: 'heading' }))).toHaveProperty('items');
  expect(checkItems(chain)).toEqual({});
  const wrong = items(
    { id: 'a', type: 'text', label: '' },
    { id: 'b', type: 'choice' },
    { id: 'c', type: 'text', showIf: { field: 'a', is: ['x'] } },
    { id: 'd', type: 'text', showIf: { field: 'e', is: ['true'] } },
    { id: 'e', type: 'checkbox' },
    { id: 'f', type: 'text', showIf: { field: 'e', is: [] } },
    { id: 'g', type: 'procedure', label: '' },
  );
  expect(Object.keys(checkItems(wrong))).toEqual(['items.0.label', 'items.1.options', 'items.2.showIf', 'items.3.showIf', 'items.5.showIf', 'items.6.procedureId']);
  expect(procedureItems.safeParse([chain[0], chain[0]]).success).toBe(false);
  expect(procedureItems.safeParse([{ id: 'a', type: 'text', link: 'javascript:alert(1)' }]).success).toBe(false);
});
