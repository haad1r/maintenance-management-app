import { z } from 'zod';
import type { Cell } from '../csv';
import { EXPORT_KINDS, exportDef, type ExportColumn, INCLUDES, MOST_ROWS, PROCEDURE_FORMATS } from '../exports';
import { rangeText } from '../reports';
import type { PersonRef } from './people';
import { fromText, reportFilters, reportRange } from './report';

const keysOf = <T extends string>(o: Record<T, unknown>) => Object.keys(o) as [T, ...T[]];

export const exportSettings = z.object({
  kind: z.enum(EXPORT_KINDS),
  /** Not used by lists without dates. */
  range: reportRange.default({ preset: 'this_month' }),
  include: z.array(z.enum(keysOf(INCLUDES))).min(1, 'Choose at least one.').max(3).default(keysOf(INCLUDES)),
  procedure: z.enum(keysOf(PROCEDURE_FORMATS)).default('summary'),
  /** Null for all of them. */
  columns: z.array(z.string().max(40)).min(1, 'Choose at least one column.').max(60).nullable().default(null),
  filter: reportFilters.default([]),
});
export type ExportSettings = z.output<typeof exportSettings>;

export const exportQuery = z.object({ settings: fromText(exportSettings), limit: z.coerce.number().int().min(1).max(MOST_ROWS).default(MOST_ROWS) });
export interface ExportRows {
  /** Empty when the list has no dates. */
  from: string;
  to: string;
  columns: ExportColumn[];
  rows: Cell[][];
  /** How many there are, also beyond those given. */
  total: number;
}

/** How the page with these settings is addressed. What is usual is left out. */
export function exportSearch({ kind, range, include, procedure, columns, filter }: ExportSettings): string {
  const p = new URLSearchParams({ kind });
  if (exportDef(kind).dated) p.set('range', rangeText(range));
  if (kind === 'workorders' && include.length < 3) p.set('include', include.join());
  if (kind === 'workorders' && procedure !== 'summary') p.set('procedure', procedure);
  if (columns) p.set('columns', columns.join());
  if (filter.length) p.set('filter', JSON.stringify(filter));
  return String(p);
}

export const EVERY = ['day', 'week', 'month'] as const;
export const scheduleInput = z
  .object({
    name: z.string().trim().min(1, 'Enter a name.').max(100, 'Use 100 characters or fewer.'),
    settings: exportSettings,
    every: z.enum(EVERY),
    weekday: z.number().int().min(1).max(7).nullable().default(null),
    monthDay: z.number('Enter a day of the month.').int('Enter a whole number.').min(1, 'Enter 1 to 31.').max(31, 'Enter 1 to 31.').nullable().default(null),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time.'),
    recipientIds: z.array(z.uuid()).min(1, 'Choose at least one person.').max(50, 'Choose up to 50 people.').transform((ids) => [...new Set(ids)]),
    active: z.boolean().default(true),
  })
  .refine((s) => s.every !== 'week' || s.weekday !== null, { path: ['weekday'], message: 'Choose a day.' })
  .refine((s) => s.every !== 'month' || s.monthDay !== null, { path: ['monthDay'], message: 'Enter a day of the month.' })
  .refine((s) => !exportDef(s.settings.kind).dated || 'preset' in s.settings.range, { path: ['settings', 'range'], message: 'Choose one of the date presets, such as Last Month, so that the dates move along.' });

export interface ExportSchedule {
  id: string;
  name: string;
  settings: ExportSettings;
  every: (typeof EVERY)[number];
  /** 1 is Monday. */
  weekday: number | null;
  monthDay: number | null;
  time: string;
  recipients: PersonRef[];
  /** Those among them who get no email, because they left or may not see this list. */
  unreached: string[];
  /** When its owner left or may no longer see the list, it stops until someone else starts it. */
  ownerMayGet: boolean;
  active: boolean;
  nextAt: string | Date;
  lastSentAt: string | Date | null;
  createdBy: PersonRef | null;
  createdAt: string | Date;
}
