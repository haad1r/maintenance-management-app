import { z } from 'zod';
import { measure, MEASURE_KEYS, SPLIT_KEYS, splitsFor } from '../reports';
import type { PersonRef } from './people';
import { reportFilters, reportRange } from './report';

export const LOOKS = { line: 'Line chart', bar: 'Bar chart', table: 'Table', number: 'Numbers' } as const;
export type Look = keyof typeof LOOKS;
/** Lines go along time; bars compare records. */
export const looksFor = (by: string): Look[] => (by === 'time' ? ['line', 'number', 'table'] : ['bar', 'table']);
export const MOST_MEASURES = 4;

export const newCard = z
  .object({
    title: z.string().trim().min(1, 'Enter a title.').max(120, 'Use 120 characters or fewer.'),
    measures: z.array(z.enum(MEASURE_KEYS)).min(1, 'Choose at least one figure.').max(MOST_MEASURES, 'Choose up to four figures.'),
    by: z.enum(SPLIT_KEYS),
    show: z.enum(Object.keys(LOOKS) as [Look, ...Look[]]),
    range: reportRange,
    filter: reportFilters,
  })
  .refine((c) => new Set(c.measures.map((m) => measure(m).unit)).size === 1, { path: ['measures'], message: 'Amounts, hours and numbers of records do not fit in one report.' })
  .refine((c) => splitsFor(c.measures).includes(c.by), { path: ['by'], message: 'These figures cannot be grouped that way.' })
  .refine((c) => looksFor(c.by).includes(c.show), { path: ['show'], message: 'This does not go with how it is grouped.' });
export type NewCard = z.output<typeof newCard>;
const card = newCard.and(z.object({ id: z.uuid() }));
export type DashboardCard = z.output<typeof card>;

const title = z.string().trim().min(1, 'Enter a title.').max(120, 'Use 120 characters or fewer.');
export const createDashboard = z.object({ title, shared: z.boolean().default(false), cards: z.array(newCard).max(30).default([]) });
export const updateDashboard = z.object({ version: z.number().int(), title: title.optional(), shared: z.boolean().optional(), cards: z.array(card).max(30).optional() });

export interface DashboardRow {
  id: string;
  title: string;
  /** Others can look at it, but not change it. */
  shared: boolean;
  createdBy: PersonRef | null;
  createdAt: string | Date;
  /** By whoever asks. */
  lastViewedAt: string | Date | null;
  version: number;
  mayEdit: boolean;
  mayDelete: boolean;
}
export interface Dashboard extends DashboardRow {
  cards: DashboardCard[];
}
