import sharp from 'sharp';
import { ORIGIN, type Client, type TestApp } from './app';

export const png = () => sharp({ create: { width: 900, height: 600, channels: 3, background: '#246bfd' } }).png().toBuffer();

/** A photo carrying a location, as a phone would save it. */
export const photoWithLocation = () =>
  sharp({ create: { width: 40, height: 30, channels: 3, background: 'green' } })
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '28/1 32/1 0/1' } })
    .jpeg()
    .toBuffer();

export async function upload(t: TestApp, c: Client, name: string, data: Buffer, type = 'application/octet-stream', url = '/api/v1/files') {
  const boundary = 'test-boundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await t.app.inject({
    method: 'POST',
    url,
    payload,
    headers: {
      origin: ORIGIN,
      'content-type': `multipart/form-data; boundary=${boundary}`,
      cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
  });
  return { status: res.statusCode, body: res.json() as any };
}

export async function download(t: TestApp, c: Client | null, url: string) {
  const cookie = c ? [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; ') : '';
  const res = await t.app.inject({ method: 'GET', url, headers: { cookie } });
  return { status: res.statusCode, headers: res.headers, data: res.rawPayload };
}
