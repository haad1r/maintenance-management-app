import { afterAll, beforeAll, expect, test } from 'vitest';
import { listParams, listQuery, textFilter, uuidFilter, type ListSpec } from '../../src/server/core/listing';
import { teams } from '../../src/server/db/schema/teams';
import { makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { ctxFor } from '../helpers/ctx';

let t: TestApp;
let a: Client;
const spec: ListSpec<typeof teams> = {
  table: teams,
  searchable: [teams.name],
  filters: { colour: textFilter(teams.colour), id: uuidFilter(teams.id) },
  sorts: { name: teams.name, colour: teams.colour },
  defaultSort: 'name:asc',
};
const list = async (q: Record<string, unknown>) => listQuery(await ctxFor(t, a), spec, listParams.parse(q));
const names = async (q: Record<string, unknown>) => (await list(q)).items.map((r) => r.name);

beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t);
  const b = await makeOrg(t, 'Other');
  const row = (name: string, colour: string, organizationId = a.orgId) => ({ name, colour, organizationId, createdBy: a.userId });
  await t.db.insert(teams).values([
    row('100% Clean', 'blue'),
    row('1000 Lights', 'blue'),
    row('Grounds_A', 'red'),
    row('GroundsXA', 'red'),
    row('Foreign', 'blue', b.orgId),
    { ...row('Gone', 'blue'), deletedAt: new Date() },
  ]);
});
afterAll(() => t?.close());

test('only live records of this organization, in the default order', async () => {
  expect(await names({})).toEqual(['1000 Lights', '100% Clean', 'Grounds_A', 'GroundsXA'].sort((x, y) => x.localeCompare(y)));
});

test('search ignores case and treats % and _ as ordinary characters', async () => {
  expect(await names({ q: 'grounds' })).toHaveLength(2);
  expect(await names({ q: '100%' })).toEqual(['100% Clean']);
  expect(await names({ q: 'grounds_a' })).toEqual(['Grounds_A']);
});

test('filters by value, exclusion and emptiness', async () => {
  const f = (op: string, values?: string[]) => ({ filter: JSON.stringify([{ field: 'colour', op, values }]) });
  expect(await names(f('in', ['red']))).toHaveLength(2);
  expect(await names(f('not_in', ['red']))).toHaveLength(2);
  expect(await names(f('is_empty'))).toHaveLength(0);
  expect(await names(f('is_not_empty'))).toHaveLength(4);
});

test('pages never overlap when the sorted values are equal', async () => {
  const first = await list({ sort: 'colour:asc', limit: 1, offset: 0 });
  const rest = await list({ sort: 'colour:asc', limit: 3, offset: 1 });
  expect(first.total).toBe(4);
  expect(new Set([...first.items, ...rest.items].map((r) => r.id)).size).toBe(4);
});

test.each([
  [{ sort: 'secret:asc' }],
  [{ filter: '[{"field":"secret","op":"in","values":["x"]}]' }],
  [{ filter: '[{"field":"id","op":"in","values":["not-an-id"]}]' }],
  [{ filter: '[{"field":"colour","op":"in"}]' }],
])('refuses %j', async (q) => {
  await expect(list(q)).rejects.toMatchObject({ code: 'invalid' });
});

test.each([[{ limit: 101 }], [{ offset: -1 }], [{ filter: 'not json' }], [{ filter: '[{"field":"colour","op":"drop"}]' }]])('cannot parse %j', (q) => {
  expect(listParams.safeParse(q).success).toBe(false);
});
