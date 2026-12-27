import type { Readable } from 'node:stream';
import { notFound } from '../../core/records';
import type { Storage } from '../../core/storage';

/** For the pages that people see without signing in. */
export async function organizationLogo({ logoFileId }: { logoFileId: string | null }, storage: Storage): Promise<Readable> {
  if (!logoFileId) throw notFound();
  return storage.read(`${logoFileId}-thumb`);
}
