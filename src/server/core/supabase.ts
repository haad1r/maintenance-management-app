import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { AppError } from './errors';
import type { SupabaseSettings } from './settings';
import { requireKey, type Storage } from './storage';

const ATTEMPTS = 3;
const ANSWER_MS = 60_000;

export interface SupabaseStorage extends Storage {
  /** Null when it is not there. */
  sizeOf(key: string): Promise<number | null>;
  /** Refuses a bucket that is missing, or that anyone on the internet could read. */
  check(): Promise<void>;
}

/** Files in a private bucket. Only this server has the key to it; browsers get files through the app. */
export function supabaseStorage({ url, key: secret, bucket }: SupabaseSettings): SupabaseStorage {
  const inBucket = encodeURIComponent(bucket);

  /** Every request here may be repeated without harm, so a short failure is not shown to anyone. */
  const ask = async (method: string, path: string, body?: { data: Buffer | string; type: string }, headers: Record<string, string> = {}): Promise<Response> => {
    for (let attempt = 1; ; attempt++) {
      // Only until the answer begins: someone may download a large file slowly.
      const waiting = new AbortController();
      const timer = setTimeout(() => waiting.abort(), ANSWER_MS);
      try {
        const res = await fetch(`${url}/storage/v1/${path}`, {
          method, redirect: 'error', signal: waiting.signal,
          headers: { authorization: `Bearer ${secret}`, apikey: secret, ...(body ? { 'content-type': body.type } : {}), ...headers },
          ...(body ? { body: typeof body.data === 'string' ? body.data : new Uint8Array(body.data) } : {}),
        });
        if (attempt === ATTEMPTS || (res.status < 500 && res.status !== 429)) return res;
        await res.body?.cancel();
      } catch (err) {
        if (attempt === ATTEMPTS) throw new Error(`The file storage could not be reached: ${(err as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
      await new Promise((r) => setTimeout(r, attempt * 500));
    }
  };
  const refused = async (what: string, res: Response) => new Error(`The file storage refused to ${what} (${res.status}): ${(await res.text().catch(() => '')).slice(0, 300)}`);
  /** A missing file is answered with 400 or 404, depending on the version. */
  const isMissing = (status: number, text: string) => status === 404 || (status === 400 && /not.?found|404/i.test(text));

  return {
    async put(key, data, type) {
      const res = await ask('POST', `object/${inBucket}/${requireKey(key)}`, { data, type }, { 'x-upsert': 'true' });
      if (!res.ok) throw await refused('keep a file', res);
      await res.body?.cancel();
    },
    async read(key) {
      const res = await ask('GET', `object/authenticated/${inBucket}/${requireKey(key)}`);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        if (isMissing(res.status, text)) throw new AppError('not_found', 'This file is no longer there.');
        throw new Error(`The file storage refused to give a file (${res.status}): ${text.slice(0, 300)}`);
      }
      return res.body ? Readable.fromWeb(res.body as ReadableStream) : Readable.from([]);
    },
    async delete(key) {
      // Asked as a list, which is also answered well when the file is gone already.
      const res = await ask('DELETE', `object/${inBucket}`, { data: JSON.stringify({ prefixes: [requireKey(key)] }), type: 'application/json' });
      if (!res.ok) throw await refused('delete a file', res);
      await res.body?.cancel();
    },
    async sizeOf(key) {
      const res = await ask('HEAD', `object/authenticated/${inBucket}/${requireKey(key)}`);
      const size = res.headers.get('content-length');
      return res.ok && size !== null ? Number(size) : null;
    },
    async check() {
      const res = await ask('GET', `bucket/${inBucket}`);
      if (!res.ok) throw new Error(`The bucket "${bucket}" could not be opened (${res.status}). Check SUPABASE_URL, SUPABASE_SERVICE_KEY and SUPABASE_BUCKET.`);
      const { public: open } = (await res.json()) as { public?: boolean };
      if (open !== false) throw new Error(`The bucket "${bucket}" is public, so anyone could read its files. Make it private in Supabase, then start again.`);
    },
  };
}
