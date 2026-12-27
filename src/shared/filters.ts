import { z } from 'zod';

export const FILTER_OPS = ['in', 'not_in', 'between', 'is_empty', 'is_not_empty'] as const;

/** `between` takes [from, to]; either may be an empty string to leave that side open. */
export const filterSchema = z.object({
  field: z.string().max(40),
  op: z.enum(FILTER_OPS),
  values: z.array(z.string().max(200)).max(200).optional(),
});
export type Filter = z.infer<typeof filterSchema>;

export interface Page<T> {
  items: T[];
  total: number;
}
