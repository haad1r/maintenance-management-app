import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { inTx, loadContext } from '../../src/server/core/context';
import { partStock, stockMoves } from '../../src/server/db/schema/parts';
import { moveStock } from '../../src/server/modules/parts/stock';
import { minus, needsRestock, sumOf } from '../../src/shared/stock';
import { makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let hall: string;
let shed: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  shed = ok(await a.post('/locations', { name: 'Shed' }), 201).id;
});
afterAll(() => t?.close());

const make = async (quantity: number) => ok(await a.post('/parts', { name: 'Bolt', stock: [{ locationId: hall, quantity, minimum: 1 }] }), 201).id as string;
const quantities = async (id: string) => Object.fromEntries(ok(await a.get(`/parts/${id}`)).stock.map((s: any) => [s.location.name, s.quantity]));
const moves = async (id: string) => ok(await a.get(`/parts/${id}/moves`)).items as any[];

test('quantities add up exactly', () => {
  expect(sumOf([0.1, 0.2, 0.3])).toBe(0.6);
  expect(minus(0.3, 0.1)).toBe(0.2);
  expect([needsRestock({ quantity: 2, minimum: 2 }), needsRestock({ quantity: 3, minimum: 2 }), needsRestock({ quantity: -1, minimum: null })]).toEqual([true, false, false]);
});

test('two people taking the last one at once are both counted', async () => {
  const id = await make(1);
  const ctx = (await loadContext({ db: t.db, clock: t.clock }, a.userId))!;
  const take = () => inTx(ctx, (tx) => moveStock(tx, { partId: id, locationId: hall, change: -1, reason: 'used' }));
  const after = (await Promise.all([take(), take()])).map((r) => r.after).sort();
  expect(after).toEqual([-1, 0]);
  expect(await quantities(id)).toEqual({ Hall: -1 });
  expect(ok(await a.get(`/parts/${id}`)).needsRestock).toBe(true);
  expect((await moves(id)).map((m) => [m.change, m.after, m.reason])).toEqual([[-1, -1, 'used'], [-1, 0, 'used'], [1, 1, 'initial']]);
});

test('a count, new stock and a transfer are each written down', async () => {
  const id = await make(10);
  ok(await a.post(`/parts/${id}/adjust`, { locationId: hall, quantity: 7.5, note: 'Counted again' }));
  ok(await a.post(`/parts/${id}/restock`, { locationId: shed, quantity: 2 }));
  ok(await a.post(`/parts/${id}/transfer`, { fromId: hall, toId: shed, quantity: 0.5 }));
  expect(await quantities(id)).toEqual({ Hall: 7, Shed: 2.5 });
  expect((await moves(id)).map((m) => [m.location.name, m.reason, m.change, m.after, m.note])).toEqual([
    ['Shed', 'transferred', 0.5, 2.5, ''],
    ['Hall', 'transferred', -0.5, 7, ''],
    ['Shed', 'received', 2, 2, ''],
    ['Hall', 'adjusted', -2.5, 7.5, 'Counted again'],
    ['Hall', 'initial', 10, 10, ''],
  ]);
  expect((await moves(id))[0].by.id).toBe(a.userId);
  // Counting the same number changes nothing.
  ok(await a.post(`/parts/${id}/adjust`, { locationId: hall, quantity: 7 }));
  expect(await moves(id)).toHaveLength(5);
});

test('a transfer happens whole or not at all', async () => {
  const id = await make(2);
  const move = (more: object) => a.post(`/parts/${id}/transfer`, { fromId: hall, toId: shed, quantity: 1, ...more });
  expect((await move({ quantity: 3 })).body.error.fields).toHaveProperty('quantity');
  expect((await move({ toId: hall })).status).toBe(422);
  expect((await move({ toId: crypto.randomUUID() })).status).toBe(422);
  expect((await move({ quantity: 0 })).status).toBe(422);
  expect(await quantities(id)).toEqual({ Hall: 2 });
  expect(await moves(id)).toHaveLength(1);
});

test('the history always ends at what is there', async () => {
  for (const s of await t.db.select().from(partStock)) {
    const rows = (await t.db.select().from(stockMoves).where(eq(stockMoves.partId, s.partId))).filter((m) => m.locationId === s.locationId);
    expect(sumOf(rows.map((m) => m.change))).toBe(s.quantity);
    expect(rows.sort((x, y) => x.id - y.id).at(-1)?.after ?? 0).toBe(s.quantity);
  }
});
