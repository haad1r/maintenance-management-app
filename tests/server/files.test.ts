import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { download, photoWithLocation, png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let b: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
});
afterAll(() => t?.close());

test('a picture can be uploaded and read back, with a small version', async () => {
  const { status, body } = await upload(t, a, 'Boiler room.png', await png());
  expect(status).toBe(201);
  expect(body).toMatchObject({ name: 'Boiler room.png', type: 'image/png' });
  const full = await download(t, a, body.url);
  expect(full.status).toBe(200);
  expect(full.headers['content-type']).toBe('image/png');
  expect((await sharp(full.data).metadata()).width).toBe(900);
  const thumb = await download(t, a, body.thumbnailUrl);
  expect((await sharp(thumb.data).metadata()).width).toBeLessThanOrEqual(320);
});

test('photo location data is removed', async () => {
  const original = await photoWithLocation();
  expect((await sharp(original).metadata()).exif).toBeTruthy();
  const { body } = await upload(t, a, 'photo.jpg', original);
  const stored = await download(t, a, body.url);
  expect((await sharp(stored.data).metadata()).exif).toBeUndefined();
});

test('a file over 25 MB is refused and one of exactly 25 MB is not', async () => {
  const limit = 25 * 1024 * 1024;
  const over = await upload(t, a, 'big.txt', Buffer.alloc(limit + 1, 'a'));
  expect(over.status).toBe(422);
  expect(over.body.error.message).toMatch(/25 MB/);
  expect((await upload(t, a, 'fits.txt', Buffer.alloc(limit, 'a'))).status).toBe(201);
});

test.each([
  ['page.png', '<html><script>alert(1)</script></html>'],
  ['page.html', '<html></html>'],
  ['drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
  ['program.exe', 'MZ'],
  ['data.txt', 'a\u0000b'],
  ['empty.txt', ''],
])('refuses %s with the wrong content or type', async (name, content) => {
  expect((await upload(t, a, name, Buffer.from(content))).status).toBe(422);
});

test('documents are sent as downloads and never sniffed', async () => {
  const { body } = await upload(t, a, "list (final)'s.csv", Buffer.from('a,b\n1,2\n'), 'text/html');
  expect(body).toMatchObject({ type: 'text/csv', thumbnailUrl: null });
  const res = await download(t, a, body.url);
  expect(res.headers['content-disposition']).toMatch(/^attachment/);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['content-security-policy']).toContain("default-src 'none'");
});

test('files need a session in the same organization', async () => {
  const { body } = await upload(t, a, 'private.png', await png());
  expect((await download(t, null, body.url)).status).toBe(401);
  expect((await download(t, b, body.url)).status).toBe(404);
  expect((await download(t, b, body.thumbnailUrl)).status).toBe(404);
});

test('an Administrator sets and clears the organization logo; others cannot', async () => {
  const { body } = await upload(t, a, 'logo.png', await png());
  expect((await a.send('PUT', '/org/logo', { fileId: body.id })).status).toBe(200);
  expect((await a.get('/me')).body.organization.logoUrl).toBe(body.thumbnailUrl);
  expect((await b.send('PUT', '/org/logo', { fileId: body.id })).status).toBe(422);
  const p = await addMember(t, a.orgId);
  expect((await p.send('PUT', '/org/logo', { fileId: null })).status).toBe(403);
  await a.send('PUT', '/org/logo', { fileId: null });
  expect((await a.get('/me')).body.organization.logoUrl).toBeNull();
});

/** Full of fine detail, as a real photo is, so that it cannot be stored small as it is. */
const busy = (width: number, height: number, channels: 3 | 4) => sharp(randomBytes(width * height * channels), { raw: { width, height, channels } });

test('a large photo is made smaller, and says so in its name', { timeout: 60_000 }, async () => {
  const original = await busy(4032, 3024, 3).jpeg({ quality: 92 }).toBuffer();
  const { status, body } = await upload(t, a, 'Boiler label.png', original);
  expect(status).toBe(201);
  expect(body).toMatchObject({ name: 'Boiler label.jpg', type: 'image/jpeg' });
  expect(body.size).toBeLessThan(original.length / 4);
  const stored = await download(t, a, body.url);
  expect(stored.headers['content-type']).toBe('image/jpeg');
  expect(await sharp(stored.data).metadata()).toMatchObject({ width: 2048, height: 1536 });
});

test('a large picture with see-through parts keeps them', { timeout: 60_000 }, async () => {
  const { body } = await upload(t, a, 'screen.png', await busy(1600, 1000, 4).png().toBuffer());
  expect(body).toMatchObject({ name: 'screen.webp', type: 'image/webp' });
  expect((await sharp((await download(t, a, body.url)).data).metadata()).hasAlpha).toBe(true);
});

test('small pictures and moving ones stay as they are', async () => {
  expect((await upload(t, a, 'logo.png', await png())).body).toMatchObject({ name: 'logo.png', type: 'image/png' });
  const moving = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: 'red' } }).gif().toBuffer();
  const frames = await sharp([moving, moving], { join: { animated: true } }).gif().toBuffer();
  expect((await upload(t, a, 'blink.gif', frames)).body).toMatchObject({ name: 'blink.gif', type: 'image/gif' });
});
