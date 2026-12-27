import { createReadStream, createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';

/** Raised when the file itself is written differently. The layout of the database has its own number. */
const FORMAT = 1;
/** Larger than anything the app writes into one part. */
const MOST_BYTES = 256 * 1024 * 1024;
const MOST_HEADER = 64 * 1024;

export type Part =
  | { kind: 'start'; app: 'hic-maintenance'; format: number; layout: number; at: string }
  | { kind: 'rows'; table: string; rows: string[] }
  | { kind: 'file'; key: string; type: string; data: Buffer }
  /** Last, so that a file that was cut off is noticed. */
  | { kind: 'end'; tables: Record<string, number>; files: number; missing: number };

/**
 * One compressed file: for each part a line of JSON that says what it is and how long, then its contents.
 * It is written beside its final name and renamed at the end, so a half-written one never looks finished.
 */
export class ArchiveWriter {
  private zip = createGzip({ level: 6 });
  private out;
  private failed: Promise<never>;
  private half: string;
  constructor(private path: string) {
    this.half = `${path}.part`;
    this.out = createWriteStream(this.half, { mode: 0o600 });
    this.failed = new Promise((_, reject) => {
      for (const s of [this.zip, this.out]) s.on('error', reject);
    });
    this.failed.catch(() => {});
    this.zip.pipe(this.out);
  }

  private async write(header: object, data: Buffer = Buffer.alloc(0)): Promise<void> {
    for (const piece of [Buffer.from(`${JSON.stringify({ ...header, bytes: data.length })}\n`), data]) {
      if (piece.length && !this.zip.write(piece)) await Promise.race([once(this.zip, 'drain'), this.failed]);
    }
  }
  add(part: Part): Promise<void> {
    if (part.kind === 'rows') {
      const { rows, ...header } = part;
      return this.write(header, Buffer.from(JSON.stringify(rows)));
    }
    if (part.kind === 'file') {
      const { data, ...header } = part;
      return this.write(header, data);
    }
    return this.write(part);
  }
  start = (layout: number, at: Date) => this.add({ kind: 'start', app: 'hic-maintenance', format: FORMAT, layout, at: at.toISOString() });

  async finish(): Promise<void> {
    this.zip.end();
    await Promise.race([finished(this.out), this.failed]);
    await rename(this.half, this.path);
  }
  async abandon(): Promise<void> {
    this.zip.destroy();
    this.out.destroy();
    // After a full disk or a folder that may not be written to, it has closed already and never says so again.
    if (!this.out.closed) await once(this.out, 'close').catch(() => {});
    await rm(this.half, { force: true });
  }
}

const broken = (why: string) => new Error(`This backup cannot be used: ${why}`);

async function* pieces(stream: Readable): AsyncGenerator<Part> {
  let waiting: Buffer[] = [];
  let length = 0;
  const source = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const more = async (): Promise<boolean> => {
    const next = await source.next();
    if (next.done) return false;
    waiting.push(next.value);
    length += next.value.length;
    return true;
  };
  const take = (n: number): Buffer => {
    const all = waiting.length === 1 ? waiting[0]! : Buffer.concat(waiting, length);
    waiting = n < all.length ? [all.subarray(n)] : [];
    length = all.length - n;
    return all.subarray(0, n);
  };
  for (;;) {
    let line = -1;
    while (line < 0) {
      const all = Buffer.concat(waiting, length);
      waiting = length ? [all] : [];
      line = all.indexOf(10);
      if (line < 0 && length > MOST_HEADER) throw broken('it is not a backup of this app.');
      if (line < 0 && !(await more())) {
        if (length) throw broken('it ends in the middle.');
        return;
      }
    }
    let header: Part & { bytes: number };
    try {
      header = JSON.parse(take(line + 1).toString('utf8')) as typeof header;
    } catch {
      throw broken('it is not a backup of this app.');
    }
    const { bytes } = header;
    if (!Number.isInteger(bytes) || bytes < 0 || bytes > MOST_BYTES) throw broken('one of its parts has no proper length.');
    while (length < bytes) if (!(await more())) throw broken('it ends in the middle.');
    // Copied, so that a small part does not keep a large piece of the file in memory.
    const data = Buffer.from(take(bytes));
    if (header.kind === 'rows') yield { ...header, rows: JSON.parse(data.toString('utf8')) as string[] };
    else if (header.kind === 'file') yield { ...header, data };
    else yield header;
  }
}

/** Reads a backup from start to end, and stops with an error when it is not whole. */
export async function* readArchive(path: string): AsyncGenerator<Part> {
  const file = createReadStream(path);
  const zip = createGunzip();
  file.on('error', (err) => zip.destroy(err));
  let first = true;
  let ended = false;
  try {
    for await (const part of pieces(file.pipe(zip))) {
      if (first && (part.kind !== 'start' || part.app !== 'hic-maintenance')) throw broken('it is not a backup of this app.');
      if (part.kind === 'start' && part.format !== FORMAT) throw broken('it was made by a newer version of the app. Update the app first.');
      if (ended) throw broken('it goes on after its end.');
      first = false;
      ended = part.kind === 'end';
      yield part;
    }
  } catch (err) {
    if (/^Z_/.test((err as NodeJS.ErrnoException).code ?? '')) throw broken('the file is damaged or was not copied completely.');
    throw err;
  } finally {
    zip.destroy();
    file.destroy();
  }
  if (!ended) throw broken('it ends in the middle.');
}
