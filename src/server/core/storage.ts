import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import type { Settings } from './settings';
import { supabaseStorage } from './supabase';

/** Where file contents live. Keys are made by the server, never taken from a person. */
export interface Storage {
  put(key: string, data: Buffer, type: string): Promise<void>;
  read(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
}

/** A key can never lead out of the place where files are kept. */
export const isKey = (key: string): boolean => /^[\w-]{1,100}$/.test(key);
export function requireKey(key: string): string {
  if (!isKey(key)) throw new Error('Bad storage key');
  return key;
}

export function diskStorage(dir: string): Storage {
  const path = (key: string) => join(dir, requireKey(key));
  return {
    async put(key, data) {
      await mkdir(dir, { recursive: true });
      await writeFile(path(key), data);
    },
    read: async (key) => createReadStream(path(key)),
    delete: (key) => rm(path(key), { force: true }),
  };
}

export const filesDir = (dataDir: string) => resolve(dataDir, 'files');
export const storageFor = ({ supabase, dataDir }: Pick<Settings, 'supabase' | 'dataDir'>): Storage => (supabase ? supabaseStorage(supabase) : diskStorage(filesDir(dataDir)));
