import { addUnits, type Period } from './meters';
import { daysBetween } from './recurrence';

/** What is maintained. It is an asset or a location. */
export interface PlanTarget {
  id: string;
  assetId: string | null;
  locationId: string | null;
  meterId: string | null;
  /** Usage counts from here. Without it, from the last reading when the plan was saved. */
  startReading: number | null;
}
/** One set of tasks and how often it comes round. With both a time and a usage, whichever comes first. */
export interface PlanInterval {
  id: string;
  title: string;
  description: string;
  procedureId: string | null;
  time: Period | null;
  usage: number | null;
}

/** How far one interval has come for one target. */
export interface Progress {
  /** Times are counted from this date, so that the 31st never drifts. */
  anchor: string;
  /** How many have gone by since. */
  count: number;
  /** Usage is counted from this reading. Null until there is one. */
  baseline: number | null;
  /** The reading that last moved the baseline, and where it was before, in case that reading turns out to be wrong. */
  undo: { reading: string; value: number; baseline: number | null } | null;
}
export const progressKey = (target: Pick<PlanTarget, 'id'>, interval: Pick<PlanInterval, 'id'>) => `${target.id}:${interval.id}`;
export const fresh = (anchor: string, baseline: number | null = null): Progress => ({ anchor, count: 0, baseline, undo: null });

/** The next date, or one some steps after it. */
export const dateOf = ({ every, unit }: Period, { anchor, count }: Pick<Progress, 'anchor' | 'count'>, ahead = 1): string => addUnits(anchor, (count + ahead) * every, unit);

const LONGEST = { day: 1, week: 7, month: 31, year: 366 };
/** Moves on until the next date is not before this one. */
export function skipTo(time: Period, p: Progress, first: string): Progress {
  // Most of the way at once, for a start long ago.
  const passed = Math.floor(daysBetween(p.anchor, first) / (time.every * LONGEST[time.unit])) - 1;
  let count = Math.max(p.count, passed);
  while (dateOf(time, { anchor: p.anchor, count }) < first) count++;
  return { ...p, count };
}

/** Of several missed dates, only the latest one counts. */
export function skipMissed(time: Period, p: Progress, today: string): Progress {
  let { count } = p;
  while (dateOf(time, { anchor: p.anchor, count }, 2) <= today) count++;
  return count === p.count ? p : { ...p, count };
}

const rounded = (n: number) => Math.round(n * 1000) / 1000;

/** Takes in the last reading. It is due once the usage has been reached, however far past that it is. */
export function checkUsage(usage: number, before: Progress, startReading: number | null, reading: { id: string; value: number }): { progress: Progress; due: boolean } {
  const { undo } = before;
  const corrected = undo?.reading === reading.id && undo.value !== reading.value;
  const p = corrected ? { ...before, baseline: undo.baseline, undo: null } : before;
  const moved = (baseline: number): Progress => ({ ...p, baseline: rounded(baseline), undo: { reading: reading.id, value: reading.value, baseline: p.baseline } });
  if (p.baseline === null) return { progress: moved(reading.value), due: false };
  // Another meter was put in, or the last reading was wrong.
  if (reading.value < p.baseline) return { progress: p.baseline === startReading ? p : moved(reading.value), due: false };
  const times = Math.floor(rounded(reading.value - p.baseline) / usage);
  return times >= 1 ? { progress: moved(p.baseline + times * usage), due: true } : { progress: p, due: false };
}

export interface Upcoming {
  date: string;
  intervalIds: string[];
}
/** The next dates, if everything is done on time. What falls on one day comes together. */
export function upcoming(intervals: Pick<PlanInterval, 'id' | 'time'>[], of: (id: string) => Progress, n: number): Upcoming[] {
  const all = intervals.flatMap(({ id, time }) => (time ? Array.from({ length: n }, (_, i) => ({ id, date: dateOf(time, of(id), i + 1) })) : []));
  return [...new Set(all.map((x) => x.date))].sort().slice(0, n).map((date) => ({ date, intervalIds: all.filter((x) => x.date === date).map((x) => x.id) }));
}

/** What the parts of a plan make impossible together, and where to say so. */
export function planProblems({ targets, intervals }: { targets: PlanTarget[]; intervals: Pick<PlanInterval, 'time' | 'usage'>[] }): [path: string, message: string][] {
  const problems: [string, string][] = [];
  const byUsage = intervals.some((i) => i.usage !== null);
  targets.forEach((t, n) => {
    const place = t.assetId ?? t.locationId;
    if (!place || (t.assetId && t.locationId)) problems.push([`targets.${n}.assetId`, 'Choose an asset or a location.']);
    else if (targets.slice(0, n).some((o) => (o.assetId ?? o.locationId) === place)) problems.push([`targets.${n}.assetId`, 'This is listed twice.']);
    if (byUsage && !t.meterId) problems.push([`targets.${n}.meterId`, 'Choose a meter, since some of the work goes by usage.']);
  });
  intervals.forEach((i, n) => {
    if (!i.time && i.usage === null) problems.push([`intervals.${n}.time`, 'Choose how often, by time, by usage or by both.']);
  });
  return problems;
}
