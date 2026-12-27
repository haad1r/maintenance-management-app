import { z } from 'zod';
import { isReadable } from '../brand';
import { cents, idList, longText } from './common';

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz.includes('/') || tz === 'UTC';
  } catch {
    return false;
  }
};

export const DATE_FORMATS = ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'] as const;

const approvalRule = z
  .object({ minCents: cents, maxCents: cents.nullable(), approve: z.union([z.literal('automatic'), z.object({ userIds: idList.refine((ids) => ids.length > 0, 'Choose at least one person.') })]) })
  .refine((r) => r.maxCents === null || r.maxCents >= r.minCents, { path: ['maxCents'], message: 'Enter at least the lowest amount.' });

export const updateOrg = z.object({
  version: z.number().int(),
  name: z.string().trim().min(1, 'Enter a name.').max(120).optional(),
  address: z.string().trim().max(300).optional(),
  currency: z.string().refine((c) => Intl.supportedValuesOf('currency').includes(c), 'Choose a currency from the list.').optional(),
  dateFormat: z.enum(DATE_FORMATS).optional(),
  timeZone: z.string().refine(isTimeZone, 'Choose a time zone from the list.').optional(),
  defaultVisibility: z.enum(['full', 'limited']).optional(),
  allTeamEnabled: z.boolean().optional(),
  purchaseOrdersEnabled: z.boolean().optional(),
  colour: z.string().regex(/^#[0-9a-f]{6}$/i, 'Enter a colour such as #157c4d.').transform((c) => c.toLowerCase()).refine(isReadable, 'White text cannot be read on this colour. Choose a darker one.').nullable().optional(),
  emailFooter: longText.pipe(z.string().max(500, 'Use 500 characters or fewer.')).optional(),
  idleMinutes: z.number().int().min(5).max(1440).nullable().optional(),
  approvalRules: z.array(approvalRule).max(20, 'Add up to 20 rules.').optional(),
});
