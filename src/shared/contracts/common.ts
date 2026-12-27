import { z } from 'zod';

export const idParams = z.object({ id: z.uuid() });

const unique = <T>(list: T[]) => [...new Set(list)];
export const idList = z.array(z.uuid()).max(200).transform(unique);
export const version = z.number().int();
export const recordName = z.string().trim().min(1, 'Enter a name.').max(200);
export const cents = z.number('Enter an amount.').int('Use two decimals or fewer.').min(0, 'Enter 0 or more.').max(2_000_000_000, 'This amount is too large.');
export const longText = z.string().trim().max(10_000);
export const typeList = z.array(z.string().trim().min(1).max(60)).max(30).transform(unique);
export const code = z
  .string()
  .trim()
  .max(80)
  .transform((c) => c || null)
  .nullable();

/** A related record. `deleted` ones still show by name on records that already had them. */
export interface RecordRef {
  id: string;
  name: string;
  deleted: boolean;
}

export interface FileRef {
  id: string;
  name: string;
  type: string;
  size: number;
  url: string;
  thumbnailUrl: string | null;
}

/** On deleting a record that has sub-records: move them up one level, or delete them too. */
export const deleteTree = z.object({ children: z.enum(['reparent', 'delete']).optional() });
