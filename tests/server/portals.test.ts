import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { Turns } from '../../src/server/core/ratelimit';
import { removeUnusedFiles } from '../../src/server/modules/files/strangers';
import { files } from '../../src/server/db/schema/files';
import { addMember, Client, makeOrg, testApp, type TestApp } from '../helpers/app';
import { png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let staff: Client;
let other: Client;
const stranger = () => new Client(t.app);
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  staff = await addMember(t, a.orgId, 'full_user', { name: 'Sam Staff' });
  other = await makeOrg(t, 'Other');
});
let hour = 0;
// Each test starts an hour later, so that limits reached in one do not reach into the next.
beforeEach(() => t.clock.set(new Date(Date.UTC(2026, 11, 15, 10 + 2 * hour++)).toISOString()));
afterAll(() => t?.close());

const off = { shown: false, required: false };
const on = { shown: true, required: false };
const must = { shown: true, required: true };
const FIELDS = { location: on, asset: off, description: on, contact: must, pictures: on, files: off };
const portal = async (body: Record<string, unknown> = {}, c = a) => {
  const res = await c.post('/portals', { name: 'Building requests', fields: FIELDS, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const send = (token: string, body: Record<string, unknown> = {}, c = stranger()) => c.post(`/public/portals/${token}/requests`, { title: 'Leak', contact: 'Ana, 555 0100', ...body });
const newest = async () => (await a.get('/requests?limit=1&sort=number:desc')).body.items[0];
const sendFile = (token: string, name: string, data: Buffer) => upload(t, stranger(), name, data, undefined, `/api/v1/public/portals/${token}/files`);

test('a stranger asks through a portal and staff see where it came from', async () => {
  const location = (await a.post('/locations', { name: 'Kitchen' })).body;
  const p = await portal({ welcome: 'Tell us what is wrong.', supportContact: 'office@example.com' });
  const seen = (await stranger().get(`/public/portals/${p.token}`)).body;
  expect(seen).toEqual({
    name: 'Building requests', welcome: 'Tell us what is wrong.', organization: 'A', colour: null, hasLogo: false, fields: FIELDS, contactEmailOnly: false, location: null, emailUpdates: true, supportContact: 'office@example.com',
  });
  const picture = (await sendFile(p.token, 'leak.png', await png())).body;
  expect(picture).toEqual({ id: expect.any(String), name: 'leak.png' });
  const sent = await send(p.token, { description: 'Under the sink', locationId: location.id, pictures: [picture.id] });
  expect([sent.status, sent.body]).toEqual([201, { ok: true }]);
  expect(await newest()).toMatchObject({
    title: 'Leak', description: 'Under the sink', status: 'pending', location: { name: 'Kitchen' }, contact: 'Ana, 555 0100', createdBy: null, portal: { id: p.id, name: 'Building requests' }, pictures: [{ id: picture.id }],
  });
});

test('fields follow the portal', async () => {
  const p = await portal({ fields: { ...FIELDS, description: must, location: off } });
  const location = (await a.post('/locations', { name: 'Attic' })).body;
  const errors = async (body: Record<string, unknown>) => Object.keys((await send(p.token, body)).body.error?.fields ?? {});
  expect(await errors({ description: ' ', contact: '' })).toEqual(['description', 'contact']);
  expect(await errors({ description: 'x', locationId: location.id })).toEqual(['locationId']);
  expect(await errors({ title: ' ', description: 'x' })).toEqual(['title']);
  expect((await send(p.token, { description: 'x' })).status).toBe(201);
  const email = await portal({ contactEmailOnly: true });
  expect(Object.keys((await send(email.token, { contact: 'call me' })).body.error.fields)).toEqual(['contact']);
  expect((await send(email.token, { contact: 'ana@example.com' })).status).toBe(201);
});

test('names are listed only as far as the portal allows', async () => {
  const hall = (await a.post('/locations', { name: 'Big hall' })).body;
  const stage = (await a.post('/locations', { name: 'Big hall stage', parentId: hall.id })).body;
  await a.post('/locations', { name: 'Big secret vault' });
  await a.post('/assets', { name: 'Big lamp', locationId: stage.id });
  await a.post('/assets', { name: 'Big safe' });
  const names = async (token: string, kind: string) => {
    const res = await stranger().get(`/public/portals/${token}/choices/${kind}?q=big`);
    return res.status === 200 ? res.body.items.map((i: any) => i.name) : res.status;
  };
  const open = await portal({ fields: { ...FIELDS, asset: on } });
  expect(await names(open.token, 'location')).toEqual(['Big hall', 'Big hall stage', 'Big secret vault']);
  expect(await names(open.token, 'asset')).toEqual(['Big lamp', 'Big safe']);
  const closed = await portal({ fields: { ...FIELDS, location: off } });
  expect(await names(closed.token, 'location')).toBe(404);
  expect(await names(closed.token, 'asset')).toBe(404);
  const fixed = await portal({ locationId: hall.id, fields: { ...FIELDS, asset: on } });
  expect((await stranger().get(`/public/portals/${fixed.token}`)).body.location).toEqual({ id: hall.id, name: 'Big hall' });
  expect(await names(fixed.token, 'location')).toEqual(['Big hall']);
  expect(await names(fixed.token, 'asset')).toEqual(['Big lamp']);
  await send(fixed.token);
  expect((await newest()).location.name).toBe('Big hall');
  expect((await send(fixed.token, { locationId: stage.id })).status).toBe(422);
  const safe = (await a.get('/assets?q=safe')).body.items[0];
  expect((await send(fixed.token, { assetId: safe.id })).status).toBe(422);
});

test('a filled trap field looks like success and keeps nothing', async () => {
  const p = await portal();
  const before = (await a.get('/requests')).body.total;
  const res = await send(p.token, { website: 'http://spam.example' });
  expect([res.status, res.body]).toEqual([201, { ok: true }]);
  expect((await a.get('/requests')).body.total).toBe(before);
});

test('files must have been sent to the same portal, and are used once', async () => {
  const [p, q] = [await portal({ fields: { ...FIELDS, files: on } }), await portal()];
  const mine = (await upload(t, a, 'inside.png', await png())).body;
  const sent = (await sendFile(p.token, 'a.png', await png())).body;
  expect((await send(p.token, { pictures: [mine.id] })).status).toBe(422);
  expect((await send(q.token, { pictures: [sent.id] })).status).toBe(422);
  expect((await send(p.token, { pictures: [sent.id] })).status).toBe(201);
  expect((await send(p.token, { pictures: [sent.id] })).status).toBe(422);
  expect((await sendFile(p.token, 'run.exe', Buffer.from('MZ'))).status).toBe(422);
  const text = (await sendFile(p.token, 'notes.txt', Buffer.from('hello'))).body;
  expect((await send(p.token, { pictures: [text.id] })).status).toBe(422);
  expect((await send(p.token, { files: [text.id] })).status).toBe(201);
  const bare = await portal({ fields: { ...FIELDS, pictures: off } });
  expect((await sendFile(bare.token, 'a.png', await png())).status).toBe(404);
  expect((await stranger().get(`/files/${sent.id}`)).status).toBe(401);
  expect((await t.db.select().from(files).where(eq(files.id, sent.id)))[0]).toMatchObject({ uploadedBy: null, portalId: p.id });
});

test('one address can only send so many', async () => {
  const p = await portal();
  const results = [];
  for (let i = 0; i < 12; i++) results.push((await send(p.token)).status);
  expect(results).toEqual([...Array(10).fill(201), 429, 429]);
  t.clock.advance(11 * 60_000);
  expect((await send(p.token)).status).toBe(201);
});

test('links that are off, deleted, replaced or made up lead nowhere', async () => {
  const p = await portal();
  const reach = async (token: string) => [(await stranger().get(`/public/portals/${token}`)).status, (await send(token)).status, (await stranger().get(`/public/portals/${token}/choices/location`)).status];
  expect(await reach(p.token)).toEqual([200, 201, 200]);
  const closed = (await a.patch(`/portals/${p.id}`, { version: 1, enabled: false })).body;
  expect(await reach(p.token)).toEqual([404, 404, 404]);
  await a.patch(`/portals/${p.id}`, { version: closed.version, enabled: true });
  const renewed = (await a.post(`/portals/${p.id}/link`)).body;
  expect(renewed.token).not.toBe(p.token);
  expect(await reach(p.token)).toEqual([404, 404, 404]);
  expect(await reach(renewed.token)).toEqual([200, 201, 200]);
  await a.del(`/portals/${p.id}`);
  expect(await reach(renewed.token)).toEqual([404, 404, 404]);
  expect(await reach('nothing')).toEqual([404, 404, 404]);
});

test('the person hears how it went only if they asked and the portal allows it', async () => {
  const [yes, no] = [await portal(), await portal({ emailUpdates: false })];
  const mails = async (to: string) => (await t.db.select().from(emailOutbox).where(eq(emailOutbox.to, to))).map((m) => `${m.subject}: ${m.text}`);
  expect((await send(yes.token, { contact: 'no email here', wantsUpdates: true })).status).toBe(422);
  expect((await send(no.token, { contact: 'w@example.com', wantsUpdates: true })).status).toBe(422);
  await send(yes.token, { title: 'Quiet', contact: 'x@example.com' });
  await staff.post(`/requests/${(await newest()).id}/decline`, { reason: 'No' });
  expect(await mails('x@example.com')).toEqual([]);

  await send(yes.token, { title: 'Broken step', contact: 'y@example.com', wantsUpdates: true });
  await staff.post(`/requests/${(await newest()).id}/decline`, { reason: 'We are replacing the stairs.' });
  expect(await mails('y@example.com')).toEqual([expect.stringMatching(/declined[^]*Broken step[^]*We are replacing the stairs\./)]);

  await send(yes.token, { title: 'Cold tap', contact: 'z@example.com', wantsUpdates: true });
  const wo = (await staff.post('/workorders', { title: 'Tap', requestId: (await newest()).id })).body;
  expect(wo.request.by).toBe('z@example.com');
  await staff.post(`/workorders/${wo.id}/status`, { status: 'in_progress' });
  await staff.post(`/workorders/${wo.id}/status`, { status: 'done' });
  const heard = await mails('z@example.com');
  expect(heard).toHaveLength(2);
  expect(heard[0]).toMatch(/approved/);
  expect(heard[1]).toMatch(/done/);
});

test('only portal managers set them up, within their organization', async () => {
  const p = await portal();
  for (const res of [await staff.get('/portals'), await staff.post('/portals', { name: 'x', fields: FIELDS }), await staff.get(`/portals/${p.id}`), await staff.patch(`/portals/${p.id}`, { version: 1, name: 'x' }), await staff.post(`/portals/${p.id}/link`), await staff.del(`/portals/${p.id}`), await staff.get(`/portals/${p.id}/qr`)]) {
    expect(res.status).toBe(403);
  }
  for (const res of [await other.get(`/portals/${p.id}`), await other.patch(`/portals/${p.id}`, { version: 1, name: 'x' }), await other.post(`/portals/${p.id}/link`), await other.del(`/portals/${p.id}`), await other.get(`/portals/${p.id}/qr`)]) {
    expect(res.status).toBe(404);
  }
  expect((await other.get('/portals')).body.items).toEqual([]);
  expect((await stranger().get('/portals')).status).toBe(401);
  const foreign = (await other.post('/locations', { name: 'Theirs' })).body;
  expect((await a.patch(`/portals/${p.id}`, { version: 1, locationId: foreign.id })).status).toBe(422);
  expect((await a.patch(`/portals/${p.id}`, { version: 1, name: 'New name' })).body).toMatchObject({ name: 'New name', version: 2 });
  expect((await a.patch(`/portals/${p.id}`, { version: 1, name: 'Late' })).status).toBe(409);
  const qr = await a.get(`/portals/${p.id}/qr`);
  expect([qr.status, String(qr.headers['content-type'])]).toEqual([200, expect.stringContaining('image/svg+xml')]);
});

test('strangers cannot fill the disk', async () => {
  const p = await portal({ fields: { ...FIELDS, files: on } });
  const big = await sendFile(p.token, 'big.txt', Buffer.alloc(15 * 1024 * 1024 + 1, 'a'));
  expect([big.status, big.body.error.message]).toEqual([422, 'Files can be up to 15 MB.']);
  const row = { organizationId: a.orgId, name: 'x', type: 'text/plain', size: 250 * 1024 * 1024, hasThumbnail: false, portalId: p.id, createdAt: t.clock.now() };
  await t.db.insert(files).values([{ ...row, id: crypto.randomUUID() }, { ...row, id: crypto.randomUUID() }]);
  expect((await sendFile(p.token, 'a.txt', Buffer.from('a'))).status).toBe(429);
  // Asking without a file still works, and so do files the next day.
  expect((await send(p.token)).status).toBe(201);
  t.clock.advance(25 * 3600_000);
  expect((await sendFile(p.token, 'a.txt', Buffer.from('a'))).status).toBe(201);
});

test('one address cannot use up what a portal takes in an hour', async () => {
  const p = await portal();
  let taken = 0;
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < 10; i++) taken += Number((await send(p.token)).status === 201);
    t.clock.advance(10 * 60_000 + 1);
  }
  expect(taken).toBe(30);
});

test('only a few uploads are handled at once, and the rest wait their turn', async () => {
  const turns = new Turns(2, 1);
  const order: string[] = [];
  const held = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const first = held.map((h, i) => turns.run(async () => (order.push(`start ${i}`), h.promise)));
  const waiting = turns.run(async () => void order.push('third'));
  await expect(turns.run(async () => {})).rejects.toThrow(/busy/);
  expect(order).toEqual(['start 0', 'start 1']);
  held[0]!.reject(new Error('lost'));
  await expect(first[0]).rejects.toThrow('lost');
  await waiting;
  expect(order).toEqual(['start 0', 'start 1', 'third']);
  held[1]!.resolve();
  await first[1];
});

test('files nobody used are removed after a day', async () => {
  const p = await portal();
  await sendFile(p.token, 'left.png', await png());
  const used = (await sendFile(p.token, 'used.png', await png())).body;
  await send(p.token, { pictures: [used.id] });
  t.clock.advance(25 * 3600_000);
  await sendFile((await portal()).token, 'other.png', await png());
  await sendFile(p.token, 'new.png', await png());
  await removeUnusedFiles({ db: t.db, storage: { put: async () => {}, read: async () => { throw new Error(); }, delete: async () => {} }, clock: t.clock });
  const names = (await t.db.select().from(files).where(eq(files.portalId, p.id))).map((f) => f.name);
  expect(names.sort()).toEqual(['new.png', 'used.png']);
});

test('when its one location is deleted, the portal does not open up the others', async () => {
  const shed = (await a.post('/locations', { name: 'Shed' })).body;
  const p = await portal({ locationId: shed.id, fields: { ...FIELDS, location: must, asset: on } });
  await a.del(`/locations/${shed.id}`, {});
  expect((await stranger().get(`/public/portals/${p.token}`)).body).toMatchObject({ location: null, fields: { location: off, asset: off } });
  expect((await stranger().get(`/public/portals/${p.token}/choices/location`)).status).toBe(404);
  expect((await send(p.token)).status).toBe(201);
});
