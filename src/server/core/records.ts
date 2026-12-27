import { isDeepStrictEqual } from 'node:util';
import type { Changes } from '../db/schema/activity';
import { AppError } from './errors';

export const notFound = () => new AppError('not_found', 'This was not found. It may have been deleted.');

export const stale = () =>
  new AppError('stale', 'Someone else changed this while you were editing. Load the latest version and try again.');

export const invalid = (field: string, message: string) => new AppError('invalid', message, { [field]: message });

/** The fields whose values differ, for the activity log. */
export function diff<T extends object>(before: T, patch: Partial<T>): Changes {
  const changes: Changes = {};
  for (const key of Object.keys(patch) as (keyof T & string)[]) {
    if (patch[key] === undefined) continue;
    // The database returns the keys of stored objects in its own order.
    if (!isDeepStrictEqual(before[key], patch[key])) changes[key] = { from: before[key], to: patch[key] };
  }
  return changes;
}
