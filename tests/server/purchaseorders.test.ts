import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { memberships } from '../../src/server/db/schema/org';
import { roles } from '../../src/server/db/schema/roles';
import { ROLE_PRESETS, type Permission } from '../../src/shared/permissions';
import { allowedMoves, approvalFor, orderTotal, type OrderStatus } from '../../src/shared/purchasing';
import { addMember, makeOrg, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let pat: Client;
/** May approve only what a rule sends them. */
let named: Client;
let blind: Client;
let outsider: Client;
let hall: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const fields = (r: Reply) => (expect(r.status, JSON.stringify(r.body)).toBe(422), Object.keys(r.body.error.fields ?? {}));

async function settings(patch: object, c = a) {
  const { version } = ok(await c.get('/org'));
  return c.patch('/org', { version, ...patch });
}
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  outsider = await makeOrg(t, 'B');
  pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  named = await addMember(t, a.orgId, 'requester', { name: 'Named' });
  blind = await addMember(t, a.orgId, 'full_user', { name: 'Blind' });
  const permissions = ROLE_PRESETS.full_user.permissions.filter((p: Permission) => p !== 'cost.view');
  const [role] = await t.db.insert(roles).values({ organizationId: a.orgId, name: 'Blind', permissions }).returning();
  await t.db.update(memberships).set({ roleId: role!.id }).where(eq(memberships.id, blind.membershipId));
  hall = ok(await a.post('/locations', { name: 'Hall' }), 201).id;
  ok(await settings({ purchaseOrdersEnabled: true }));
  ok(await settings({ purchaseOrdersEnabled: true }, outsider));
});
afterAll(() => t?.close());

const RULES = () => [{ minCents: 0, maxCents: 5000, approve: 'automatic' }, { minCents: 5001, maxCents: 50_000, approve: { userIds: [named.userId] } }];
const withRules = async (run: () => Promise<void>) => {
  ok(await settings({ approvalRules: RULES() }));
  try {
    await run();
  } finally {
    ok(await settings({ approvalRules: [] }));
  }
};
const part = async (more: object = {}) => ok(await a.post('/parts', { name: 'Filter', unitCostCents: 1000, stock: [{ locationId: hall, quantity: 1 }], ...more }), 201).id as string;
const item = (more: object = {}) => ({ partId: null, description: 'Ladder', quantity: 2, unitCostCents: 10_000, ...more });
const make = async (more: object = {}, c = pat) => ok(await c.post('/purchaseorders', { title: 'Spring order', lines: [item()], ...more }), 201);
const read = async (id: string, c = a) => ok(await c.get(`/purchaseorders/${id}`));
const approve = async (id: string, c = a) => c.post(`/purchaseorders/${id}/approve`, { version: (await read(id)).version });
const approved = async (more: object = {}) => {
  const order = await make(more);
  return ok(await approve(order.id));
};
const receive = (id: string, lines: object[], key = crypto.randomUUID(), c = pat) => c.post(`/purchaseorders/${id}/receive`, { lines, key });
const stock = async (id: string) => ok(await a.get(`/parts/${id}`)).quantity;
const notices = async (c: Client, id: string) => (await c.get('/notifications')).body.items.filter((n: any) => n.path === `/purchaseorders/${id}`).map((n: any) => n.type);

test('every move that is allowed, and no other', () => {
  const nobody = { received: false, isApprover: false, isAdmin: false, mayEdit: false };
  const admin = { received: false, isApprover: true, isAdmin: true, mayEdit: true };
  const all: OrderStatus[] = ['requested', 'pending', 'approved', 'rejected', 'partially_fulfilled', 'fulfilled', 'complete', 'cancelled'];
  for (const s of all) expect([s, allowedMoves(s, nobody)]).toEqual([s, []]);
  expect(Object.fromEntries(all.map((s) => [s, allowedMoves(s, { ...admin, received: s === 'partially_fulfilled' || s === 'fulfilled' || s === 'complete' })]))).toEqual({
    requested: ['approved', 'rejected', 'cancelled'],
    pending: ['approved', 'rejected', 'cancelled'],
    approved: ['partially_fulfilled', 'fulfilled', 'cancelled'],
    rejected: ['cancelled'],
    partially_fulfilled: ['partially_fulfilled', 'fulfilled', 'complete'],
    fulfilled: ['complete'],
    complete: [],
    cancelled: [],
  });
  expect(allowedMoves('pending', { ...nobody, isApprover: true })).toEqual(['approved', 'rejected']);
  expect(allowedMoves('pending', { ...nobody, mayEdit: true })).toEqual(['cancelled']);
  expect(allowedMoves('fulfilled', { ...nobody, mayEdit: true, received: true })).toEqual([]);
});

test('totals are exact, and the first rule that fits decides', () => {
  const lines = [{ quantity: 2.5, unitCostCents: 1299 }, { quantity: 3, unitCostCents: 33 }];
  expect(orderTotal({ lines, taxCents: 7, extras: [{ amountCents: 100 }] })).toEqual({ totalCents: 3454, priced: true });
  expect(orderTotal({ lines: [...lines, { quantity: 1, unitCostCents: null }], taxCents: 0, extras: [] })).toEqual({ totalCents: 3347, priced: false });
  const rules = [{ minCents: 0, maxCents: 100, approve: 'automatic' as const }, { minCents: 100, maxCents: null, approve: { userIds: ['x'] } }];
  expect([0, 100, 101].map((n) => approvalFor(rules, { totalCents: n, priced: true }))).toEqual(['automatic', 'automatic', { userIds: ['x'] }]);
  expect(approvalFor([rules[1]!], { totalCents: 5, priced: true })).toBeNull();
  // What has no price yet could cost anything.
  expect(approvalFor(rules, { totalCents: 0, priced: false })).toBeNull();
});

test('an order is numbered, added up and sent to Administrators', async () => {
  const filter = await part();
  const shop = ok(await a.post('/vendors', { name: 'Shop' }), 201);
  const order = await make({ vendorId: shop.id, lines: [item(), { partId: filter, quantity: 3, unitCostCents: 1299 }], taxCents: 55, extras: [{ description: 'Delivery', amountCents: 1500 }], dueDate: '2026-12-31', notes: 'Back door', shipTo: 'Dock', billTo: 'Office' });
  expect(order).toMatchObject({ status: 'requested', vendor: { name: 'Shop' }, taxCents: 55, totalCents: 25_452, priced: true, approvers: [], moves: ['cancelled'], createdBy: { id: pat.userId } });
  expect(order.lines.map((l: any) => [l.part?.name ?? l.description, l.quantity, l.costCents, l.received])).toEqual([['Ladder', 2, 20_000, 0], ['Filter', 3, 3897, 0]]);
  expect((await make({}, a)).status).toBe('pending');
  expect((await make()).number).toBe(order.number + 2);
  expect(await notices(a, order.id)).toEqual(['order_approval']);
  expect(fields(await pat.post('/purchaseorders', { title: '', lines: [] }))).toEqual(['title', 'lines']);
  expect(fields(await pat.post('/purchaseorders', { title: 'x', lines: [{ partId: null, description: ' ', quantity: 0 }] }))).toEqual(expect.arrayContaining(['lines.0.quantity']));
  expect(fields(await pat.post('/purchaseorders', { title: 'x', lines: [{ partId: null, description: ' ', quantity: 1 }] }))).toEqual(['lines.0.description']);
  expect(fields(await pat.post('/purchaseorders', { title: 'x', lines: [{ partId: crypto.randomUUID(), quantity: 1 }] }))).toEqual(['lines']);
});

test('only those who may, approve or reject, and the requester hears of it', async () => {
  const order = await make();
  expect((await approve(order.id, pat)).status).toBe(403);
  expect((await approve(order.id, named)).status).toBe(404);
  const done = ok(await approve(order.id));
  expect(done).toMatchObject({ status: 'approved', decidedBy: { id: a.userId } });
  expect((await approve(order.id)).status).toBe(422);
  expect(await notices(pat, order.id)).toEqual(['order_approved']);
  const other = await make();
  expect(fields(await a.post(`/purchaseorders/${other.id}/reject`, { version: other.version, reason: ' ' }))).toEqual(['reason']);
  expect(ok(await a.post(`/purchaseorders/${other.id}/reject`, { version: other.version, reason: 'Too dear' }))).toMatchObject({ status: 'rejected', rejectReason: 'Too dear' });
  expect(await notices(pat, other.id)).toEqual(['order_rejected']);
  expect((await receive(other.id, [{ id: other.lines[0].id, quantity: 1 }])).status).toBe(422);
});

test('what is approved is what the approver saw', async () => {
  const order = await make();
  ok(await pat.patch(`/purchaseorders/${order.id}`, { version: order.version, lines: [item({ quantity: 200 })] }));
  expect((await a.post(`/purchaseorders/${order.id}/approve`, { version: order.version })).status).toBe(409);
  expect((await read(order.id)).status).toBe('requested');
});

test('rules approve small orders and send others to named people, who may approve only those', () => withRules(async () => {
  const small = await make({ lines: [item({ quantity: 1, unitCostCents: 5000 })] });
  expect(small).toMatchObject({ status: 'approved', decidedBy: null });
  const middle = await make({ lines: [item({ quantity: 1, unitCostCents: 5001 })] });
  expect(middle).toMatchObject({ status: 'requested', approvers: [{ id: named.userId }] });
  const large = await make({ lines: [item({ quantity: 1, unitCostCents: 50_001 })] });
  expect(large.approvers).toEqual([]);
  expect([await notices(named, middle.id), await notices(a, middle.id), await notices(named, large.id), await notices(a, large.id)]).toEqual([['order_approval'], [], [], ['order_approval']]);
  // They see only that one, with what it costs, whatever their role.
  expect(ok(await named.get('/purchaseorders')).items.map((o: any) => o.id)).toEqual([middle.id]);
  expect(await read(middle.id, named)).toMatchObject({ totalCents: 5001, moves: ['approved', 'rejected'] });
  expect((await named.get(`/purchaseorders/${large.id}`)).status).toBe(404);
  expect((await named.post('/purchaseorders', { title: 'x', lines: [item()] })).status).toBe(403);
  expect((await named.patch(`/purchaseorders/${middle.id}`, { version: middle.version, notes: 'x' })).status).toBe(403);
  expect(ok(await approve(middle.id, named)).decidedBy.id).toBe(named.userId);
  // Without a price nothing is approved by itself.
  expect((await make({ lines: [item({ unitCostCents: null })] }))).toMatchObject({ status: 'requested', priced: false });
  expect(ok(await named.get('/me')).approvesOrders).toBe(true);
}));

test('someone who left is not waited for', async () => {
  const gone = await addMember(t, a.orgId, 'full_user');
  ok(await settings({ approvalRules: [{ minCents: 0, maxCents: null, approve: { userIds: [gone.userId] } }] }));
  ok(await a.post(`/people/${gone.userId}/deactivate`));
  const order = await make();
  expect(order.approvers).toEqual([]);
  expect(await notices(a, order.id)).toEqual(['order_approval']);
  ok(await settings({ approvalRules: [] }));
});

test('changing an approved or rejected order asks again, but not for a note', async () => {
  const order = await approved();
  const noted = ok(await a.patch(`/purchaseorders/${order.id}`, { version: order.version, notes: 'Call first', dueDate: '2027-01-05' }));
  expect(noted.status).toBe('approved');
  const same = ok(await a.patch(`/purchaseorders/${order.id}`, { version: noted.version, title: 'Renamed', lines: noted.lines.map((l: any) => ({ id: l.id, partId: null, description: l.description, quantity: l.quantity, unitCostCents: l.unitCostCents })), taxCents: 0, extras: [] }));
  expect(same.status).toBe('approved');
  // Not even someone who may approve does so by editing.
  const changed = ok(await a.patch(`/purchaseorders/${order.id}`, { version: same.version, taxCents: 1 }));
  expect(changed).toMatchObject({ status: 'pending', decidedBy: null });
  const back = ok(await a.post(`/purchaseorders/${order.id}/reject`, { version: changed.version, reason: 'No' }));
  expect(ok(await pat.patch(`/purchaseorders/${order.id}`, { version: back.version, notes: 'Please' }))).toMatchObject({ status: 'pending', rejectReason: null });
});

test('receiving adds stock once, sets the unit cost, and leaves one-off items alone', async () => {
  const filter = await part();
  const order = await approved({ lines: [{ partId: filter, quantity: 5, unitCostCents: 1200 }, item()] });
  const [filters, ladders] = order.lines.map((l: any) => l.id);
  const key = crypto.randomUUID();
  const first = () => receive(order.id, [{ id: filters, quantity: 2, locationId: hall, unitCostCents: 1250 }, { id: ladders, quantity: 2 }], key);
  const twice = await Promise.all([first(), first()]);
  expect(twice.map((r) => ok(r).status)).toEqual(['partially_fulfilled', 'partially_fulfilled']);
  expect(await stock(filter)).toBe(3);
  expect(ok(await a.get(`/parts/${filter}`)).unitCostCents).toBe(1250);
  const [move] = ok(await a.get(`/parts/${filter}/moves`)).items;
  expect(move).toMatchObject({ reason: 'received', change: 2, purchaseOrder: { id: order.id, number: order.number } });
  // Too much, the wrong place, nothing at all.
  expect(fields(await receive(order.id, [{ id: filters, quantity: 4, locationId: hall }]))).toEqual(['lines.0.quantity']);
  expect(fields(await receive(order.id, [{ id: ladders, quantity: 1 }]))).toEqual(['lines.0.quantity']);
  expect(fields(await receive(order.id, [{ id: filters, quantity: 1 }]))).toEqual(['lines.0.locationId']);
  expect(fields(await receive(order.id, [{ id: filters, quantity: 1, locationId: crypto.randomUUID() }]))).toEqual(['lines.0.locationId']);
  expect((await receive(order.id, [])).status).toBe(422);
  expect((await receive(order.id, [{ id: filters, quantity: 1, locationId: hall }, { id: filters, quantity: 3, locationId: hall }])).status).toBe(422);
  expect(await stock(filter)).toBe(3);
  expect((await pat.post(`/purchaseorders/${order.id}/cancel`)).status).toBe(422);
  expect((await pat.patch(`/purchaseorders/${order.id}`, { version: (await read(order.id)).version, lines: [item()] })).status).toBe(422);
  expect((await a.del(`/purchaseorders/${order.id}`)).status).toBe(422);
  const all = ok(await receive(order.id, [{ id: filters, quantity: 3, locationId: hall }]));
  expect(all).toMatchObject({ status: 'fulfilled', moves: [] });
  expect(all.receipts.map((r: any) => [r.by.id, r.lines.map((l: any) => [l.name, l.quantity, l.location?.name ?? null])])).toEqual([
    [pat.userId, [['Filter', 2, 'Hall'], ['Ladder', 2, null]]],
    [pat.userId, [['Filter', 3, 'Hall']]],
  ]);
  expect(await stock(filter)).toBe(6);
  expect((await receive(order.id, [{ id: filters, quantity: 1, locationId: hall }])).status).toBe(422);
  expect((await pat.post(`/purchaseorders/${order.id}/complete`)).status).toBe(403);
  expect(ok(await a.post(`/purchaseorders/${order.id}/complete`)).status).toBe('complete');
  expect((await a.patch(`/purchaseorders/${order.id}`, { version: all.version + 1, notes: 'x' })).status).toBe(422);
});

test('a cancelled order receives nothing', async () => {
  const filter = await part();
  const order = await approved({ lines: [{ partId: filter, quantity: 5 }] });
  expect(ok(await pat.post(`/purchaseorders/${order.id}/cancel`)).status).toBe('cancelled');
  expect((await receive(order.id, [{ id: order.lines[0].id, quantity: 1, locationId: hall }])).status).toBe(422);
  expect((await approve(order.id)).status).toBe(422);
  expect(await stock(filter)).toBe(1);
  ok(await pat.del(`/purchaseorders/${order.id}`));
  expect((await a.get(`/purchaseorders/${order.id}`)).status).toBe(404);
});

test('without the permission there are no amounts, nor can they be set or lost', async () => {
  const order = await make({ taxCents: 98_765, extras: [{ description: 'Delivery', amountCents: 43_210 }] });
  const seen = await read(order.id, blind);
  expect(seen).toMatchObject({ taxCents: null, totalCents: null, extras: [{ description: 'Delivery', amountCents: null }] });
  expect(seen.lines[0]).toMatchObject({ unitCostCents: null, costCents: null });
  expect((await blind.post('/purchaseorders', { title: 'x', lines: [item()] })).status).toBe(403);
  const asked = ok(await blind.post('/purchaseorders', { title: 'x', lines: [{ partId: null, description: 'Ladder', quantity: 1 }] }), 201);
  expect((await read(asked.id)).priced).toBe(false);
  expect((await blind.patch(`/purchaseorders/${order.id}`, { version: order.version, taxCents: 1 })).status).toBe(403);
  // A line they leave in place keeps its price.
  ok(await blind.patch(`/purchaseorders/${order.id}`, { version: order.version, lines: [{ id: seen.lines[0].id, partId: null, description: 'Ladder', quantity: 3 }, { partId: null, description: 'Rope', quantity: 1 }] }));
  expect((await read(order.id)).lines.map((l: any) => [l.description, l.quantity, l.unitCostCents])).toEqual([['Ladder', 3, 10_000], ['Rope', 1, null]]);
  const text = JSON.stringify([(await blind.get('/purchaseorders')).body, (await blind.get(`/purchaseorders/${order.id}`)).body, (await blind.get('/notifications')).body, (await t.db.select().from(emailOutbox)).map((e) => e.text)]).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '');
  for (const secret of ['98765', '987.65', '43210', '10000']) expect(text).not.toContain(secret);
  expect((await blind.get('/purchaseorders?sort=totalCents:asc')).status).toBe(422);
  // The rules say amounts too.
  expect(ok(await pat.get('/org'))).not.toHaveProperty('approvalRules');
  expect(ok(await a.get('/org'))).toHaveProperty('approvalRules');
});

test('orders are found by status, vendor, part and what waits for me', async () => {
  const filter = await part();
  const shop = ok(await a.post('/vendors', { name: 'Other shop' }), 201);
  const order = await make({ vendorId: shop.id, lines: [{ partId: filter, quantity: 1 }] });
  const find = async (field: string, values: string[], c = a) => ok(await c.get(`/purchaseorders?filter=${encodeURIComponent(JSON.stringify([{ field, op: 'in', values }]))}`)).items.map((o: any) => o.id);
  expect(await find('vendor', [shop.id])).toEqual([order.id]);
  expect(await find('part', [filter])).toEqual([order.id]);
  expect(await find('waitsForMe', ['yes'])).toContain(order.id);
  expect(await find('waitsForMe', ['yes'], pat)).toEqual([]);
  ok(await approve(order.id));
  expect(await find('waitsForMe', ['yes'])).not.toContain(order.id);
  expect(await find('status', ['approved'])).toContain(order.id);
});

test('switching the feature off hides everything and keeps it', async () => {
  const filter = await part();
  const order = await approved({ lines: [{ partId: filter, quantity: 5 }] });
  ok(await receive(order.id, [{ id: order.lines[0].id, quantity: 1, locationId: hall }]));
  expect((await pat.patch('/org', { version: 1, purchaseOrdersEnabled: false })).status).toBe(403);
  ok(await settings({ purchaseOrdersEnabled: false }));
  expect(ok(await a.get('/me')).organization.purchaseOrdersEnabled).toBe(false);
  for (const r of [await a.get('/purchaseorders'), await a.get(`/purchaseorders/${order.id}`), await a.post('/purchaseorders', { title: 'x', lines: [item()] }), await a.post(`/purchaseorders/${order.id}/complete`), await receive(order.id, [{ id: order.lines[0].id, quantity: 1, locationId: hall }])]) expect(r.status).toBe(404);
  expect(ok(await a.get(`/parts/${filter}/moves`)).items[0].purchaseOrder).toBeNull();
  expect(ok(await a.get('/notifications/settings')).items.some((s: any) => s.type.startsWith('order_'))).toBe(false);
  ok(await settings({ purchaseOrdersEnabled: true }));
  expect(await read(order.id)).toMatchObject({ status: 'partially_fulfilled' });
  expect(await stock(filter)).toBe(2);
});

test('rules are checked, and other organizations are kept apart', async () => {
  expect((await settings({ approvalRules: [{ minCents: 5, maxCents: 1, approve: 'automatic' }] })).status).toBe(422);
  expect((await settings({ approvalRules: [{ minCents: 0, maxCents: null, approve: { userIds: [] } }] })).status).toBe(422);
  expect((await settings({ approvalRules: [{ minCents: 0, maxCents: null, approve: { userIds: [outsider.userId] } }] })).status).toBe(422);
  const order = await make();
  for (const r of [await outsider.get(`/purchaseorders/${order.id}`), await outsider.patch(`/purchaseorders/${order.id}`, { version: 1, notes: 'x' }), await outsider.post(`/purchaseorders/${order.id}/approve`, { version: 1 }), await receive(order.id, [{ id: order.lines[0].id, quantity: 1 }], undefined, outsider)]) expect(r.status).toBe(404);
  const filter = await part();
  expect(fields(await outsider.post('/purchaseorders', { title: 'x', lines: [{ partId: filter, quantity: 1 }] }))).toEqual(['lines']);
  // A line of another order is not taken over.
  const second = await make();
  expect((await pat.patch(`/purchaseorders/${second.id}`, { version: second.version, lines: [item({ id: order.lines[0].id })] })).status).toBe(422);
});

test('a role that approves orders sees them and their amounts, whatever else it lacks', async () => {
  const [role] = await t.db.insert(roles).values({ organizationId: a.orgId, name: 'Treasurer', permissions: ['purchaseorder.approve'] }).returning();
  const treasurer = await addMember(t, a.orgId, 'full_user', { name: 'Treasurer' });
  await t.db.update(memberships).set({ roleId: role!.id }).where(eq(memberships.id, treasurer.membershipId));
  const order = await make();
  expect(await notices(treasurer, order.id)).toEqual(['order_approval']);
  expect(ok(await treasurer.get('/me')).approvesOrders).toBe(true);
  expect(await read(order.id, treasurer)).toMatchObject({ totalCents: 20_000, moves: ['approved', 'rejected'] });
  ok(await approve(order.id, treasurer));
});

test('a delivery sent again with other numbers is refused, not dropped without a word', async () => {
  const order = await approved();
  const line = order.lines[0].id;
  const key = crypto.randomUUID();
  ok(await receive(order.id, [{ id: line, quantity: 1, locationId: null }], key));
  ok(await receive(order.id, [{ id: line, quantity: 1, locationId: null }], key));
  const again = await receive(order.id, [{ id: line, quantity: 2, locationId: null }], key);
  expect([again.status, again.body.error.message]).toEqual([422, expect.stringContaining('already saved')]);
  expect((await receive(order.id, [{ id: line, quantity: 1, locationId: null, unitCostCents: 5 }], key, a)).status).toBe(422);
  expect((await read(order.id)).lines[0].received).toBe(1);
});
