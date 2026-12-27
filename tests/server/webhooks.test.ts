import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { loadContext, inTx } from '../../src/server/core/context';
import { recordActivity } from '../../src/server/core/activity';
import { forgetOldDeliveries, isPublic, type Outcome, post, WebhookSender } from '../../src/server/modules/integrations/deliver';
import { eventOf, WEBHOOK_EVENTS } from '../../src/shared/webhooks';
import { addMember, Client, makeOrg, testApp, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
let sent: { url: string; headers: Record<string, string>; body: any; raw: string }[] = [];
let answer: (url: string) => Promise<Outcome> | Outcome;
const fine: Outcome = { ok: true, httpStatus: 200, error: '' };
const broken: Outcome = { ok: false, httpStatus: 500, error: 'It answered 500.' };
const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
let sender: WebhookSender;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  sender = new WebhookSender({
    ...t,
    send: async (url, headers, raw) => {
      sent.push({ url, headers, raw, body: JSON.parse(raw) });
      return answer(url);
    },
  });
});
afterAll(() => t?.close());
beforeEach(async () => {
  for (const c of [a]) for (const w of (await c.get('/webhooks')).body.items) await c.del(`/webhooks/${w.id}`);
  sent = [];
  answer = () => fine;
});

const hook = async (events: string[], more: object = {}, by = a) => ok(await by.post('/webhooks', { name: 'Office', url: 'https://hooks.example.com/in', events, ...more }), 201);
const log = async (w: any) => ok(await a.get(`/webhooks/${w.id}/deliveries`)).items;

test('a message is signed, and says what happened to what', async () => {
  const w = await hook(['workorder.created', 'workorder.status_changed']);
  const wo = ok(await a.post('/workorders', { title: 'Leak' }), 201);
  ok(await a.patch(`/workorders/${wo.id}`, { version: wo.version, title: 'Big leak' }));
  ok(await a.post(`/workorders/${wo.id}/status`, { status: 'in_progress' }));
  expect(sent).toHaveLength(0);
  await sender.run();
  expect(sent.map((s) => s.body.event).sort()).toEqual(['workorder.created', 'workorder.status_changed']);
  const changed = sent.find((s) => s.body.event === 'workorder.status_changed')!;
  expect(changed.body).toMatchObject({ subject: { type: 'workorder', id: wo.id }, at: t.clock.now().toISOString(), changes: { status: { from: 'open', to: 'in_progress' } } });
  const [, seconds, mac] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(changed.headers['x-hic-signature']!)!;
  expect(createHmac('sha256', w.secret).update(`${seconds}.${changed.raw}`).digest('hex')).toBe(mac);
  expect((await log(w)).map((d: any) => [d.status, d.httpStatus, d.attempts])).toEqual([['sent', 200, 1], ['sent', 200, 1]]);
  await sender.run();
  expect(sent).toHaveLength(2);
});

test('nothing is sent about a change that was not saved', async () => {
  const w = await hook(['workorder.created']);
  const ctx = (await loadContext(t, a.userId))!;
  await expect(inTx(ctx, async (tx) => {
    await recordActivity(tx, { subjectType: 'workorder', subjectId: crypto.randomUUID(), verb: 'created' });
    throw new Error('no');
  })).rejects.toThrow('no');
  expect(await log(w)).toEqual([]);
});

test('a failed message is tried again five times, ever later, and can be sent again by hand', async () => {
  answer = () => broken;
  const w = await hook(['workorder.deleted']);
  const wo = ok(await a.post('/workorders', { title: 'x' }), 201);
  ok(await a.del(`/workorders/${wo.id}`));
  await sender.run();
  for (const minutes of [1, 5, 30, 120, 720]) {
    const before = sent.length;
    t.clock.advance(minutes * 60_000 - 1000);
    await sender.run();
    expect(sent.length).toBe(before);
    t.clock.advance(1000);
    await sender.run();
    expect(sent.length).toBe(before + 1);
  }
  expect(await log(w)).toMatchObject([{ status: 'failed', attempts: 6, httpStatus: 500, error: 'It answered 500.', nextAt: null }]);
  expect((await a.get('/webhooks')).body.items[0].lastStatus).toBe('failed');
  expect(new Set(sent.map((s) => s.body.id)).size).toBe(1);
  answer = () => fine;
  ok(await a.post(`/webhooks/${w.id}/deliveries/${(await log(w))[0].id}/again`));
  await sender.run();
  expect(await log(w)).toMatchObject([{ status: 'sent', attempts: 1, error: '' }]);
});

test('a receiver that does not answer holds up only its own messages', async () => {
  let release = (_: Outcome) => {};
  answer = (url) => (url.includes('slow') ? new Promise<Outcome>((r) => (release = r)) : fine);
  await hook(['workorder.created'], { name: 'Slow', url: 'https://slow.example.com/' });
  const quick = await hook(['workorder.created'], { name: 'Quick' });
  ok(await a.post('/workorders', { title: 'one' }), 201);
  const first = sender.run();
  await expect.poll(async () => (await log(quick))[0]?.status).toBe('sent');
  ok(await a.post('/workorders', { title: 'two' }), 201);
  const second = sender.run();
  await expect.poll(async () => (await log(quick)).map((d: any) => d.status)).toEqual(['sent', 'sent']);
  expect(sent.filter((s) => s.url.includes('slow'))).toHaveLength(1);
  release(fine);
  await Promise.all([first, second]);
});

test('a paused webhook hears nothing, and a deleted one is gone with its log', async () => {
  const w = await hook(['workorder.created'], { active: false });
  ok(await a.post('/workorders', { title: 'x' }), 201);
  expect((await a.post(`/webhooks/${w.id}/test`)).status).toBe(422);
  const on = ok(await a.patch(`/webhooks/${w.id}`, { version: 1, active: true }));
  expect((await a.patch(`/webhooks/${w.id}`, { version: 1, name: 'late' })).status).toBe(409);
  await sender.run();
  expect(sent).toHaveLength(0);
  ok(await a.post(`/webhooks/${on.id}/test`));
  await sender.run();
  expect(sent[0]!.body).toMatchObject({ event: 'test', subject: null });
  ok(await a.post(`/webhooks/${on.id}/test`));
  ok(await a.del(`/webhooks/${on.id}`));
  await sender.run();
  expect(sent).toHaveLength(1);
  expect((await a.get(`/webhooks/${on.id}/deliveries`)).status).toBe(404);
});

test('a part that runs low and a meter reading are told about', async () => {
  await hook(['part.low_stock', 'meter.reading_added']);
  const place = ok(await a.post('/locations', { name: 'Store' }), 201);
  const part = ok(await a.post('/parts', { name: 'Filter', stock: [{ locationId: place.id, quantity: 5, minimum: 2 }] }), 201);
  const wo = ok(await a.post('/workorders', { title: 'x' }), 201);
  ok(await a.post(`/workorders/${wo.id}/parts`, { partId: part.id, locationId: place.id, quantity: 4 }), 201);
  const meter = ok(await a.post('/meters', { name: 'Boiler', unit: 'h' }), 201);
  ok(await a.post(`/meters/${meter.id}/readings`, { value: 3 }), 201);
  await sender.run();
  expect(sent.map((s) => [s.body.event, s.body.subject.id]).sort()).toEqual([['meter.reading_added', meter.id], ['part.low_stock', part.id]]);
});

test('only administrators, and only their own organization’s', async () => {
  const w = await hook(['workorder.created']);
  const user = await addMember(t, a.orgId, 'full_user');
  expect((await user.get('/webhooks')).status).toBe(403);
  expect((await user.post('/webhooks', {})).status).not.toBe(201);
  const b = await makeOrg(t, 'B');
  for (const res of [await b.patch(`/webhooks/${w.id}`, { version: 1, name: 'x' }), await b.del(`/webhooks/${w.id}`), await b.get(`/webhooks/${w.id}/deliveries`), await b.post(`/webhooks/${w.id}/test`)]) expect(res.status).toBe(404);
  ok(await b.post('/workorders', { title: 'theirs' }), 201);
  await sender.run();
  expect(sent).toHaveLength(0);
  for (const url of ['ftp://example.com', 'nonsense', 'https://me:secret@example.com']) expect((await a.post('/webhooks', { name: 'x', url, events: ['workorder.created'] })).status, url).toBe(422);
  expect((await a.post('/webhooks', { name: 'x', url: 'https://example.com', events: [] })).status).toBe(422);
});

test('the log is kept for thirty days', async () => {
  const w = await hook(['workorder.created']);
  ok(await a.post(`/webhooks/${w.id}/test`));
  t.clock.advance(29 * 24 * 3600_000);
  ok(await a.post(`/webhooks/${w.id}/test`));
  t.clock.advance(2 * 24 * 3600_000);
  await forgetOldDeliveries(t);
  expect(await log(w)).toHaveLength(1);
});

test('each event comes from something that really happens', () => {
  expect(eventOf('workorder', 'repeated')).toBe('workorder.created');
  expect(eventOf('workorder', 'commented')).toBeNull();
  expect(eventOf('constructor', 'name')).toBeNull();
  expect(eventOf('quote', 'denied')).toBe('quote.denied');
  expect(Object.keys(WEBHOOK_EVENTS).every((e) => e === 'part.low_stock' || eventOf(...(e.split('.') as [string, string])) === e)).toBe(true);
});

test('addresses inside the network are not public', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'localhost', '']) expect(isPublic(ip), ip).toBe(false);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111']) expect(isPublic(ip), ip).toBe(true);
});

/** A real receiver on this computer, which only these tests may reach. */
async function receiver(handle: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; url: string }> {
  const server = createServer(handle).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { server, url: `http://localhost:${(server.address() as AddressInfo).port}/` };
}

test('sending refuses inside addresses by name or number, does not follow, and does not wait for ever', async () => {
  let hits = 0;
  const { server, url } = await receiver((req, res) => {
    hits++;
    if (req.url === '/moved') res.writeHead(302, { location: '/' }).end();
    else if (req.url === '/silent') return;
    else if (req.url === '/wrong') res.writeHead(404).end('x'.repeat(100_000));
    else {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => res.writeHead(body === '{"a":"é"}' && req.method === 'POST' ? 204 : 400).end());
    }
  });
  try {
    const port = new URL(url).port;
    for (const inside of [url, `http://127.0.0.1:${port}/`, `http://2130706433:${port}/`, `http://0x7f.1:${port}/`, `http://[::1]:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`]) expect((await post(inside, {}, '{}')).error, inside).toBe('This address is inside a private network.');
    expect(hits).toBe(0);
    const allowed = () => true;
    expect(await post(url, {}, '{"a":"é"}', { allowed })).toEqual({ ok: true, httpStatus: 204, error: '' });
    expect(await post(`${url}moved`, {}, '{}', { allowed })).toMatchObject({ ok: false, httpStatus: 302 });
    expect(hits).toBe(2);
    expect(await post(`${url}wrong`, {}, '{}', { allowed })).toMatchObject({ ok: false, httpStatus: 404, error: 'It answered 404.' });
    expect((await post(`${url}silent`, {}, '{}', { allowed, timeoutMs: 200 })).error).toMatch(/No answer within/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
  expect((await post(url, {}, '{}', { allowed: () => true })).ok).toBe(false);
});
