import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { addMember, Client, makeOrg, testApp, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let b: Client;
let guest: Client;
let customer: any;
let filter: any;
let signature: string;
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const labour = { kind: 'labour', description: 'Fitting', quantity: 1.5, unitCents: 6000 };
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
  guest = new Client(t.app);
  customer = ok(await a.post('/customers', { name: 'Cedar Hall', newLocation: true, contacts: [{ name: 'Chris', email: 'chris@example.com' }, { name: 'No mail', phone: '555' }] }), 201);
  filter = ok(await a.post('/parts', { name: 'Air filter', unitCostCents: 777 }), 201);
  const png = await sharp({ create: { width: 60, height: 20, channels: 4, background: '#000' } }).png().toBuffer();
  signature = `data:image/png;base64,${png.toString('base64')}`;
});
afterAll(() => t?.close());

const make = async (more: object = {}) => ok(await a.post('/quotes', { title: 'New boiler', customerId: customer.id, taxPercent: 10, lines: [labour, { kind: 'part', partId: filter.id, quantity: 2, unitCents: 1500 }], ...more }), 201);
const send = async (q: any, emails: string[] = []) => ok(await a.post(`/quotes/${q.id}/send`, { version: q.version, emails }));
const sent = async (more: object = {}) => send(await make(more));
const approve = (q: any, more: object = {}) => guest.post(`/public/quotes/${q.token}`, { status: 'approved', version: q.version, name: 'Chris', signature, ...more });

test('a quote is numbered and added up, and a part is called by its name', async () => {
  const q = await make({ terms: 'Within 30 days', notes: 'Inside only', customerOrderNumber: 'PO-7' });
  expect(q).toMatchObject({ status: 'draft', customer: { name: 'Cedar Hall' }, subtotalCents: 12_000, taxCents: 1200, totalCents: 13_200, token: null, customerOrderNumber: 'PO-7' });
  expect(q.lines.map((l: any) => [l.kind, l.description, l.part?.name ?? null, l.totalCents])).toEqual([['labour', 'Fitting', null, 9000], ['part', 'Air filter', 'Air filter', 3000]]);
  expect((await make()).number).toBe(q.number + 1);
  const changed = ok(await a.patch(`/quotes/${q.id}`, { version: 1, lines: [labour] }));
  expect(changed.totalCents).toBe(9900);
  expect((await a.patch(`/quotes/${q.id}`, { version: 1, title: 'Late' })).status).toBe(409);
  expect((await a.get('/quotes?q=boiler')).body.total).toBe(2);
});

test('sending makes a link and writes to the contacts chosen, and to nobody else', async () => {
  const draft = await make();
  expect((await a.post(`/quotes/${draft.id}/send`, { version: draft.version, emails: ['stranger@example.com'] })).status).toBe(422);
  const q = await send(draft, ['chris@example.com']);
  expect(q.status).toBe('sent');
  const mail = await t.db.select().from(emailOutbox).where(and(eq(emailOutbox.organizationId, a.orgId), eq(emailOutbox.to, 'chris@example.com')));
  expect(mail).toHaveLength(1);
  expect(mail[0]!.text).toContain(`/quote/${q.token}`);
  expect((await a.patch(`/quotes/${q.id}`, { version: q.version, title: 'Dearer' })).status).toBe(422);
  expect((await send(q)).token).toBe(q.token);
});

test('the customer sees the quote and nothing more', async () => {
  const q = await sent({ notes: 'We could go lower' });
  const { body } = await guest.get(`/public/quotes/${q.token}`);
  expect(body).toMatchObject({ customer: 'Cedar Hall', title: 'New boiler', totalCents: 13_200, status: 'sent', expired: false, organization: { name: 'A' } });
  const text = JSON.stringify(body);
  for (const secret of ['go lower', '777', filter.id, customer.id, a.userId, q.id]) expect(text).not.toContain(secret);
  expect((await guest.get('/public/quotes/nothing')).status).toBe(404);
});

test('approving needs a name and a signature, and happens once', async () => {
  const q = await sent();
  expect((await approve(q, { name: ' ' })).status).toBe(422);
  expect((await approve(q, { signature: 'data:image/png;base64,AAAA' })).status).toBe(422);
  expect((await approve(q, { signature: undefined })).status).toBe(422);
  expect((await approve(q, { version: q.version - 1 })).status).toBe(409);
  expect(ok(await approve(q, { customerOrderNumber: 'PO-1' }))).toMatchObject({ status: 'approved', signedName: 'Chris' });
  expect((await approve(q)).status).toBe(422);
  const now = ok(await a.get(`/quotes/${q.id}`));
  expect(now).toMatchObject({ status: 'approved', signedName: 'Chris', decidedBy: null, customerOrderNumber: 'PO-1', signature: { type: 'image/png' } });
  expect((await a.get(now.signature.url)).status).toBe(200);
  expect((await b.get(now.signature.url)).status).toBe(404);
});

test('a quote taken back for changes cannot be approved at the old price', async () => {
  const q = await sent();
  const draft = ok(await a.post(`/quotes/${q.id}/revise`, { version: q.version }));
  expect(draft).toMatchObject({ status: 'draft', token: null });
  expect((await approve(q)).status).toBe(404);
  const dearer = ok(await a.patch(`/quotes/${q.id}`, { version: draft.version, lines: [{ ...labour, unitCents: 9000 }] }));
  const again = await send(dearer);
  expect(again.token).not.toBe(q.token);
  expect((await approve({ ...again, version: q.version })).status).toBe(409);
  ok(await approve(again));
});

test('a signature counts only for what was signed, and an answer nobody saw is not taken back', async () => {
  const q = await sent({ customerOrderNumber: 'PO-7' });
  ok(await approve(q, { customerOrderNumber: '' }));
  expect((await a.post(`/quotes/${q.id}/revise`, { version: q.version })).status).toBe(409);
  const signed = ok(await a.get(`/quotes/${q.id}`));
  expect(signed).toMatchObject({ status: 'approved', customerOrderNumber: '' });
  const draft = ok(await a.post(`/quotes/${q.id}/revise`, { version: signed.version }));
  const dearer = await send(ok(await a.patch(`/quotes/${q.id}`, { version: draft.version, lines: [{ ...labour, unitCents: 90000 }] })));
  expect(ok(await a.post(`/quotes/${q.id}/decide`, { version: dearer.version, status: 'approved' }))).toMatchObject({ status: 'approved', signedName: null, signature: null });
});

test('a customer stays while a quote still needs them', async () => {
  const club = ok(await a.post('/customers', { name: 'Chess Club', newLocation: true }), 201);
  const q = await send(ok(await a.post('/quotes', { title: 'Shelves', customerId: club.id, lines: [labour] }), 201));
  expect((await a.del(`/customers/${club.id}`)).status).toBe(422);
  ok(await a.post(`/quotes/${q.id}/decide`, { version: q.version, status: 'approved' }));
  expect((await a.del(`/customers/${club.id}`)).body.error.message).toContain(`#${q.number}`);
  ok(await a.post('/workorders', { title: 'Shelves', quoteId: q.id }), 201);
  ok(await a.del(`/customers/${club.id}`));
});

test('an expired quote can be read but not approved, on the organization’s own day', async () => {
  expect((await a.post('/quotes', { title: 'x', customerId: customer.id, lines: [labour], validUntil: '2026-12-01' })).status).toBe(201);
  const late = await make({ validUntil: '2026-12-01' });
  expect((await a.post(`/quotes/${late.id}/send`, { version: late.version })).body.error.fields.validUntil).toBeTruthy();
  const q = await sent({ validUntil: '2026-12-15' });
  t.clock.set('2026-12-16T04:30:00Z');
  expect((await guest.get(`/public/quotes/${q.token}`)).body.expired).toBe(false);
  t.clock.set('2026-12-16T05:30:00Z');
  expect((await guest.get(`/public/quotes/${q.token}`)).body.expired).toBe(true);
  expect((await approve(q)).status).toBe(422);
  t.clock.set('2026-12-15T15:00:00Z');
});

test('someone inside can write down the answer, and whoever made it hears what the customer says', async () => {
  const pat = await addMember(t, a.orgId, 'full_user', { name: 'Pat' });
  const q = ok(await pat.post('/quotes', { title: 'Gutters', customerId: customer.id, lines: [labour] }), 201);
  const out = ok(await pat.post(`/quotes/${q.id}/send`, { version: q.version }));
  ok(await guest.post(`/public/quotes/${out.token}`, { status: 'denied', version: out.version, name: 'Chris', reason: 'Too dear' }));
  expect((await a.get(`/quotes/${q.id}`)).body).toMatchObject({ status: 'denied', denyReason: 'Too dear' });
  const notice = (await pat.get('/notifications')).body.items[0];
  expect(notice).toMatchObject({ type: 'quote_denied', guest: 'Chris', detail: 'Too dear', path: `/quotes/${q.id}` });
  const other = await sent();
  expect(ok(await a.post(`/quotes/${other.id}/decide`, { version: other.version, status: 'approved' }))).toMatchObject({ status: 'approved', decidedBy: { id: a.userId } });
});

test('an approved quote becomes one work order, for that customer, and approves its request', async () => {
  const request = ok(await a.post('/requests', { title: 'It is cold', locationId: customer.locations[0].id }), 201);
  expect(request.customer.name).toBe('Cedar Hall');
  const q = await sent({ requestId: request.id });
  expect((await a.post('/workorders', { title: 'Early', quoteId: q.id })).status).toBe(422);
  ok(await approve(q));
  const order = ok(await a.post('/workorders', { title: 'Fit it', quoteId: q.id }), 201);
  expect(order).toMatchObject({ customer: { name: 'Cedar Hall' }, quote: { id: q.id, number: q.number }, request: { id: request.id } });
  expect((await a.get(`/requests/${request.id}`)).body.status).toBe('approved');
  expect((await a.post('/workorders', { title: 'Twice', quoteId: q.id })).status).toBe(422);
  expect((await a.post(`/quotes/${q.id}/revise`, { version: (await a.get(`/quotes/${q.id}`)).body.version })).status).toBe(422);
  ok(await a.del(`/workorders/${order.id}`));
  expect((await a.get(`/quotes/${q.id}`)).body.workOrder).toBeNull();
  ok(await a.post('/workorders', { title: 'Again', quoteId: q.id }), 201);
});

test('roles, deleted quotes and the other organization', async () => {
  const requester = await addMember(t, a.orgId, 'requester');
  expect((await requester.get('/quotes')).status).toBe(403);
  const q = await sent();
  for (const res of [await b.get(`/quotes/${q.id}`), await b.patch(`/quotes/${q.id}`, { version: 1 }), await b.post(`/quotes/${q.id}/send`, { version: 1 }), await b.post(`/quotes/${q.id}/revise`, { version: 1 }), await b.post(`/quotes/${q.id}/decide`, { version: 1, status: 'approved' }), await b.del(`/quotes/${q.id}`)]) expect(res.status).toBe(404);
  expect((await b.post('/quotes', { title: 'x', customerId: customer.id, lines: [labour] })).status).toBe(422);
  expect((await b.post('/workorders', { title: 'x', quoteId: q.id })).status).toBe(404);
  ok(await a.del(`/quotes/${q.id}`));
  expect((await guest.get(`/public/quotes/${q.token}`)).status).toBe(404);
});
