import { addDays, addMonths, endOfMonth, endOfWeek, format, formatISO, parseISO, startOfMonth, startOfWeek } from 'date-fns';

/** Calendar dates such as 2026-12-31, never moments in time, so the browser's own clock setting does not matter. */
export type Period = 'month' | 'week';
const MONDAY = { weekStartsOn: 1 } as const;
const iso = (d: Date) => formatISO(d, { representation: 'date' });

function between(first: Date, last: Date): string[] {
  const days: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(iso(d));
  return days;
}

/** The whole weeks that contain the month. */
export function monthDays(on: string): string[] {
  const d = parseISO(on);
  return between(startOfWeek(startOfMonth(d), MONDAY), endOfWeek(endOfMonth(d), MONDAY));
}
export function weekDays(on: string): string[] {
  const d = parseISO(on);
  return between(startOfWeek(d, MONDAY), endOfWeek(d, MONDAY));
}
export const daysOf = (on: string, period: Period) => (period === 'month' ? monthDays(on) : weekDays(on));

export function shift(on: string, period: Period, by: 1 | -1): string {
  const d = parseISO(on);
  return iso(period === 'month' ? addMonths(startOfMonth(d), by) : addDays(d, 7 * by));
}

export function periodTitle(on: string, period: Period): string {
  if (period === 'month') return format(parseISO(on), 'MMMM yyyy');
  const week = weekDays(on);
  const [from, to] = [parseISO(week[0]!), parseISO(week[6]!)];
  const start = from.getFullYear() === to.getFullYear() ? 'MMMM d' : 'MMMM d, yyyy';
  return `${format(from, start)} – ${format(to, from.getMonth() === to.getMonth() ? 'd, yyyy' : 'MMMM d, yyyy')}`;
}
