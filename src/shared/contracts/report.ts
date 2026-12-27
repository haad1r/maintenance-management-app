import { z } from 'zod';
import { filterSchema } from '../filters';
import { daysBetween } from '../recurrence';
import { MEASURE_KEYS, type Measure, RANGE_PRESETS, type RangePreset, SPLIT_KEYS, type Step } from '../reports';
import type { AssetStatus, CRITICALITIES } from './asset';
import type { FeedEntry } from './comment';
import type { RecordRef } from './common';
import { calendarDate } from './workorder';

export const reportRange = z.union([
  z.object({ preset: z.enum(Object.keys(RANGE_PRESETS) as [RangePreset, ...RangePreset[]]) }),
  z
    .object({ from: calendarDate, to: calendarDate })
    .refine((r) => r.from <= r.to, { path: ['to'], message: 'The last day cannot be before the first.' })
    .refine((r) => daysBetween(r.from, r.to) <= 3660, 'Choose up to ten years.'),
], 'Choose a date range.');
export const reportFilters = z.array(filterSchema).max(30);

/** Objects arrive in the address as text. */
export const fromText = <T extends z.ZodType>(schema: T) =>
  z.string().max(20_000).transform((text, issues) => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      issues.addIssue({ code: 'custom', message: 'This could not be read.' });
      return z.NEVER;
    }
  }).pipe(schema);

export const reportQuery = z.object({
  measures: z.string().transform((s) => [...new Set(s.split(','))]).pipe(z.array(z.enum(MEASURE_KEYS)).min(1).max(12)),
  by: z.enum(SPLIT_KEYS).default('time'),
  range: fromText(reportRange),
  filter: fromText(reportFilters).default([]),
});

const onOff = z.enum(['yes', 'no']).default('yes').transform((v) => v === 'yes');
export const activityQuery = z.object({
  filter: fromText(reportFilters).default([]),
  comments: onOff,
  /** Off leaves only work that was created, completed or deleted. */
  updates: onOff,
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});
/** Something that happened, and the work order it happened to. */
export type ActivityItem = FeedEntry & { id: string; workOrder: { id: string; number: number; title: string; dueDate: string | null; deleted: boolean } };

export const healthQuery = z.object({ range: fromText(reportRange), filter: fromText(reportFilters).default([]) });
/** Times are in hours. What cannot be worked out, such as a mean of nothing, is null. */
export interface AssetHealthRow {
  id: string;
  name: string;
  status: AssetStatus;
  criticality: (typeof CRITICALITIES)[number] | null;
  location: RecordRef | null;
  types: string[];
  availability: number | null;
  planned: number;
  unplanned: number;
  failures: number;
  /** Null for those who may not see costs. */
  labourCents: number | null;
  partsCents: number | null;
}
export interface AssetHealth {
  from: string;
  to: string;
  step: Step;
  at: string;
  now: { online: number; unplanned: number; planned: number; untracked: number };
  /** In percent, whatever the chosen range. */
  last30Days: number | null;
  totals: { availability: number | null; planned: number; unplanned: number; failures: number; mtbf: number | null; mttr: number | null };
  points: { start: string; availability: number | null; planned: number; unplanned: number }[];
  assets: AssetHealthRow[];
  /** Of unplanned downtime, the longest first. */
  reasons: { reason: string | null; hours: number; failures: number }[];
}

/** Averages of nothing are null. Money is in cents and left out for those who may not see it. */
export type Figures = Partial<Record<Measure, number | null>>;
export interface ReportPoint {
  start: string;
  values: Figures;
}
export interface ReportRow {
  /** Null for work that has none. */
  id: string | null;
  name: string;
  deleted?: boolean;
  /** How many people a team has. */
  members?: number;
  values: Figures;
}
export interface ReportData {
  from: string;
  to: string;
  step: Step;
  totals: Figures;
  /** One of these two, depending on how the report is split. */
  points: ReportPoint[] | null;
  rows: ReportRow[] | null;
  /** Filters that mean nothing for requests. */
  ignored: string[];
}
