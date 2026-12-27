import { endOfMonth, endOfYear, formatISO, parseISO, startOfISOWeek, startOfMonth, startOfYear, subMonths, subYears } from 'date-fns';
import { addDays, daysBetween } from './recurrence';

export const RANGE_PRESETS = {
  last_7_days: 'Last 7 Days',
  last_30_days: 'Last 30 Days',
  last_7_weeks: 'Last 7 Weeks',
  last_3_months: 'Last 3 Months',
  last_6_months: 'Last 6 Months',
  last_12_months: 'Last 12 Months',
  this_week: 'This Week',
  this_month: 'This Month',
  last_month: 'Last Month',
  this_year: 'This Year',
  last_year: 'Last Year',
} as const;
export type RangePreset = keyof typeof RANGE_PRESETS;
/** Calendar dates, both included. */
export interface Dates {
  from: string;
  to: string;
}
/** A named range moves on with the days. */
export type Range = { preset: RangePreset } | Dates;
export const USUAL_RANGE: Range = { preset: 'last_7_weeks' };

const iso = (d: Date) => formatISO(d, { representation: 'date' });

export function resolveRange(range: Range, today: string): Dates {
  if (!('preset' in range)) return { from: range.from, to: range.to };
  const now = parseISO(today);
  const back = (from: Date) => ({ from: iso(from), to: today });
  switch (range.preset) {
    case 'last_7_days': return { from: addDays(today, -7), to: today };
    case 'last_30_days': return { from: addDays(today, -30), to: today };
    case 'last_7_weeks': return { from: addDays(today, -49), to: today };
    case 'last_3_months': return back(subMonths(now, 3));
    case 'last_6_months': return back(subMonths(now, 6));
    case 'last_12_months': return back(subMonths(now, 12));
    case 'this_week': {
      const monday = iso(startOfISOWeek(now));
      return { from: monday, to: addDays(monday, 6) };
    }
    case 'this_month': return { from: iso(startOfMonth(now)), to: iso(endOfMonth(now)) };
    case 'last_month': return { from: iso(startOfMonth(subMonths(now, 1))), to: iso(endOfMonth(subMonths(now, 1))) };
    case 'this_year': return { from: iso(startOfYear(now)), to: iso(endOfYear(now)) };
    case 'last_year': return { from: iso(startOfYear(subYears(now, 1))), to: iso(endOfYear(subYears(now, 1))) };
  }
}

export type Step = 'day' | 'week' | 'month';
export function stepOf({ from, to }: Dates): Step {
  const days = daysBetween(from, to) + 1;
  return days <= 14 ? 'day' : days <= 190 ? 'week' : 'month';
}

/** The first day of each step. The first can begin before the range does; what happened then is not counted. */
export function pointsOf({ from, to }: Dates, step: Step): string[] {
  const first = step === 'day' ? from : iso(step === 'week' ? startOfISOWeek(parseISO(from)) : startOfMonth(parseISO(from)));
  const next = (d: string) => (step === 'day' ? addDays(d, 1) : step === 'week' ? addDays(d, 7) : iso(startOfMonth(parseISO(addDays(d, 31)))));
  const points: string[] = [];
  for (let at = first; at <= to; at = next(at)) points.push(at);
  return points;
}

/** Where the numbers come from, and which day they count on. */
export type Source = 'created' | 'completed' | 'due' | 'spent' | 'answers' | 'requests';
export type Tone = 'blue' | 'green' | 'orange' | 'red' | 'grey' | 'purple';
interface MeasureDef {
  label: string;
  unit: 'count' | 'hours' | 'money';
  source: Source;
  tone: Tone;
}
const count = (label: string, source: Source, tone: Tone): MeasureDef => ({ label, unit: 'count', source, tone });

export const MEASURES = {
  created: count('Created', 'created', 'blue'),
  completed: count('Completed', 'completed', 'green'),
  preventive: count('Preventive', 'created', 'green'),
  reactive: count('Reactive', 'created', 'blue'),
  other: count('Other', 'created', 'purple'),
  repeating: count('Repeating', 'created', 'green'),
  not_repeating: count('Non-Repeating', 'created', 'blue'),
  status_open: count('Open', 'created', 'blue'),
  status_on_hold: count('On Hold', 'created', 'orange'),
  status_in_progress: count('In Progress', 'created', 'purple'),
  status_done: count('Done', 'created', 'green'),
  priority_none: count('None', 'created', 'grey'),
  priority_low: count('Low', 'created', 'green'),
  priority_medium: count('Medium', 'created', 'orange'),
  priority_high: count('High', 'created', 'red'),
  on_time: count('On Time', 'due', 'green'),
  late: count('Done Late', 'due', 'orange'),
  overdue: count('Overdue', 'due', 'red'),
  hours_to_complete: { label: 'Average Time to Complete', unit: 'hours', source: 'completed', tone: 'blue' },
  mttr: { label: 'Mean Time to Repair', unit: 'hours', source: 'completed', tone: 'purple' },
  hours_logged: { label: 'Time Logged', unit: 'hours', source: 'spent', tone: 'blue' },
  labour_cost: { label: 'Labor Cost', unit: 'money', source: 'spent', tone: 'blue' },
  parts_cost: { label: 'Parts Cost', unit: 'money', source: 'spent', tone: 'orange' },
  other_cost: { label: 'Other Costs', unit: 'money', source: 'spent', tone: 'purple' },
  total_cost: { label: 'Total Cost', unit: 'money', source: 'spent', tone: 'green' },
  passed: count('Pass', 'answers', 'green'),
  flagged: count('Flag', 'answers', 'orange'),
  failed: count('Fail', 'answers', 'red'),
  requested: count('Requested', 'requests', 'blue'),
  req_pending: count('Pending', 'requests', 'orange'),
  req_approved: count('Approved', 'requests', 'green'),
  req_declined: count('Declined', 'requests', 'red'),
} satisfies Record<string, MeasureDef>;
export type Measure = keyof typeof MEASURES;
export const MEASURE_KEYS = Object.keys(MEASURES) as [Measure, ...Measure[]];
export const measure = (m: Measure): MeasureDef => MEASURES[m];

const FREE: Tone[] = ['blue', 'green', 'orange', 'purple', 'red', 'grey'];
/** Each figure keeps its own colour, unless another one beside it has it already. */
export function tonesOf(measures: Measure[]): Tone[] {
  const taken: Tone[] = [];
  for (const m of measures) taken.push([measure(m).tone, ...FREE].find((t) => !taken.includes(t)) ?? 'grey');
  return taken;
}

export const SPLITS = { time: 'Time', team: 'Team', user: 'User', asset: 'Asset', location: 'Location', category: 'Category', asset_type: 'Asset Type', vendor: 'Vendor' } as const;
export type Split = keyof typeof SPLITS;
export const SPLIT_KEYS = Object.keys(SPLITS) as [Split, ...Split[]];
const FOR_REQUESTS: Split[] = ['time', 'asset', 'location', 'asset_type'];
/** Requests have no team, person, category or vendor. */
export const splitsFor = (measures: Measure[]): Split[] => (measures.some((m) => measure(m).source === 'requests') ? FOR_REQUESTS : SPLIT_KEYS);

export interface ReportDef {
  key: string;
  title: string;
  hint?: string;
  measures: Measure[];
  /** One figure as a share of some others. */
  ratio?: { label: string; of: Measure; among: Measure[] };
}
export const REPORTS: ReportDef[] = [
  { key: 'created_completed', title: 'Created vs. Completed', measures: ['created', 'completed'], ratio: { label: 'Completed Ratio', of: 'completed', among: ['created'] } },
  { key: 'type', title: 'Work Orders by Type', hint: 'Work orders made in this period, by work type.', measures: ['preventive', 'reactive', 'other'], ratio: { label: 'Total Preventive Ratio', of: 'preventive', among: ['preventive', 'reactive', 'other'] } },
  { key: 'repeating', title: 'Non-Repeating vs. Repeating', hint: 'Work orders made in this period. Repeating ones have a repeat pattern or come from a maintenance plan.', measures: ['not_repeating', 'repeating'], ratio: { label: 'Repeating Ratio', of: 'repeating', among: ['not_repeating', 'repeating'] } },
  { key: 'status', title: 'Status', hint: 'Work orders made in this period, by what they are now.', measures: ['status_open', 'status_on_hold', 'status_in_progress', 'status_done'] },
  { key: 'priority', title: 'Priority', hint: 'Work orders made in this period, by priority.', measures: ['priority_none', 'priority_low', 'priority_medium', 'priority_high'] },
  { key: 'on_time', title: 'On-Time vs. Overdue', hint: 'Work orders due in this period. Overdue ones are still not done.', measures: ['on_time', 'late', 'overdue'], ratio: { label: 'On-Time Ratio', of: 'on_time', among: ['on_time', 'late', 'overdue'] } },
  { key: 'time_to_complete', title: 'Time to Complete', hint: 'From when a work order was made until it was done. Mean Time to Repair counts reactive work only.', measures: ['hours_to_complete', 'mttr'] },
  { key: 'time', title: 'Time Logged', hint: 'Time added to work orders, on the day it was worked.', measures: ['hours_logged'] },
  { key: 'cost', title: 'Costs', hint: 'On the day the time was worked or the cost was added.', measures: ['labour_cost', 'parts_cost', 'other_cost', 'total_cost'] },
  { key: 'inspection', title: 'Inspection Check Results', hint: 'Answers to inspection checks in procedures.', measures: ['passed', 'flagged', 'failed'], ratio: { label: 'Pass Ratio', of: 'passed', among: ['passed', 'flagged', 'failed'] } },
  { key: 'requests', title: 'Work Requests', hint: 'Requests made in this period, by what was decided.', measures: ['req_pending', 'req_approved', 'req_declined'], ratio: { label: 'Approved Ratio', of: 'req_approved', among: ['req_pending', 'req_approved', 'req_declined'] } },
];

/** A share in percent, or null when there is nothing to share. */
export function shareOf({ of, among }: NonNullable<ReportDef['ratio']>, values: Partial<Record<Measure, number | null>>): number | null {
  const all = among.reduce((n, m) => n + (values[m] ?? 0), 0);
  return all ? ((values[of] ?? 0) / all) * 100 : null;
}

/** A named range as its name, any other as `from~to`. For addresses. */
export const rangeText = (r: Range): string => ('preset' in r ? r.preset : `${r.from}~${r.to}`);
