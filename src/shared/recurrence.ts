import { z } from 'zod';

/** How work repeats. Weekdays count from Sunday (0); `nth` -1 is the last one in the month. */
const every = z.number('Enter a number.').int().min(1, 'Enter 1 or more.').max(99, 'Enter 99 or less.');
const weekday = z.number().int().min(0).max(6);
export const recurrenceRule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily'), every }),
  z.object({
    kind: z.literal('weekly'),
    every,
    weekdays: z.array(weekday).min(1, 'Choose at least one day.').transform((l) => [...new Set(l)].sort((a, b) => a - b)),
  }),
  z.object({ kind: z.literal('monthly_date'), every, day: z.number().int().min(1).max(31) }),
  z.object({ kind: z.literal('monthly_weekday'), every, nth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]), weekday }),
  z.object({ kind: z.literal('yearly'), every, month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31) }),
]);
export type Recurrence = z.output<typeof recurrenceRule>;
export type RecurrenceKind = Recurrence['kind'];

export const RECURRENCE_KINDS = ['daily', 'weekly', 'monthly_date', 'monthly_weekday', 'yearly'] as const satisfies readonly RecurrenceKind[];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Calendar dates only, worked out in UTC so that clock changes cannot move them.
const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const parts = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(), weekday: d.getUTCDay() };
};
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

export const addDays = (date: string, days: number) => iso(Date.parse(date) + days * DAY_MS);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** The 31st of a shorter month is its last day. */
const onDay = (year: number, month: number, day: number) => iso(Date.UTC(year, month, Math.min(day, lastDay(year, month))));

function onWeekday(year: number, month: number, nth: number, weekday: number) {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const day = 1 + ((weekday - first + 7) % 7) + 7 * ((nth === -1 ? 5 : nth) - 1);
  return iso(Date.UTC(year, month, day > lastDay(year, month) ? day - 7 : day));
}

/** The first date in the pattern after this one. */
export function nextDate(rule: Recurrence, after: string): string {
  const { year, month, weekday } = parts(after);
  switch (rule.kind) {
    case 'daily':
      return addDays(after, rule.every);
    case 'weekly': {
      const later = rule.weekdays.find((d) => d > weekday);
      return addDays(after, later === undefined ? 7 * rule.every + rule.weekdays[0]! - weekday : later - weekday);
    }
    case 'monthly_date':
    case 'monthly_weekday': {
      // Date.UTC carries month 13 into the next year.
      const at = (m: number) => {
        const first = parts(iso(Date.UTC(year, m, 1)));
        return rule.kind === 'monthly_date' ? onDay(first.year, first.month, rule.day) : onWeekday(first.year, first.month, rule.nth, rule.weekday);
      };
      return at(month) > after ? at(month) : at(month + rule.every);
    }
    case 'yearly': {
      const at = (y: number) => onDay(y, rule.month - 1, rule.day);
      return at(year) > after ? at(year) : at(year + rule.every);
    }
  }
}

/**
 * When the work after this one is due: the next date in the pattern that is not already past.
 * `planned` is the date the pattern gave, for work that was then moved to `due`.
 */
export function nextDue(rule: Recurrence, due: string, today: string, planned: string = due): string {
  let date = nextDate(rule, planned);
  while (date <= due || date < today) date = nextDate(rule, date);
  return date;
}

/** Whether the pattern could have given this date. How many weeks or months apart does not matter. */
export const inPattern = (rule: Recurrence, date: string) => rule.kind === 'daily' || nextDate({ ...rule, every: 1 }, addDays(date, -1)) === date;

/** The plain form of each pattern, taken from the due date. */
export function ruleFor(kind: RecurrenceKind, date: string): Recurrence {
  const { year, month, day, weekday } = parts(date);
  switch (kind) {
    case 'daily':
      return { kind, every: 1 };
    case 'weekly':
      return { kind, every: 1, weekdays: [weekday] };
    case 'monthly_date':
      return { kind, every: 1, day };
    case 'monthly_weekday':
      return { kind, every: 1, nth: day + 7 > lastDay(year, month) && day > 28 ? -1 : (Math.ceil(day / 7) as 1 | 2 | 3 | 4), weekday };
    case 'yearly':
      return { kind, every: 1, month: month + 1, day };
  }
}

/** Moves the pattern along when the due date changes. Several chosen weekdays stay as they were. */
export function followDate(rule: Recurrence, date: string): Recurrence {
  if (rule.kind === 'weekly' && rule.weekdays.length > 1) return rule;
  const moved = { ...ruleFor(rule.kind, date), every: rule.every } as Recurrence;
  const { year, month, day } = parts(date);
  if (rule.kind === 'monthly_weekday' && rule.nth === -1 && day + 7 > lastDay(year, month)) return { ...moved, nth: -1 } as Recurrence;
  return moved;
}

const ordinal = (n: number) => {
  const ending = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${ending}`;
};
const NTH: Record<number, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', [-1]: 'last' };
const UNIT: Record<RecurrenceKind, string> = { daily: 'day', weekly: 'week', monthly_date: 'month', monthly_weekday: 'month', yearly: 'year' };
const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/** For example "Every 2 weeks on Monday and Thursday". */
export function describe(rule: Recurrence): string {
  const start = rule.every === 1 ? `Every ${UNIT[rule.kind]}` : `Every ${rule.every} ${UNIT[rule.kind]}s`;
  switch (rule.kind) {
    case 'daily':
      return start;
    case 'weekly':
      return `${start} on ${listed(rule.weekdays.map((d) => WEEKDAYS[d]!))}`;
    case 'monthly_date':
      return `${start} on the ${ordinal(rule.day)}`;
    case 'monthly_weekday':
      return `${start} on the ${NTH[rule.nth]} ${WEEKDAYS[rule.weekday]}`;
    case 'yearly':
      return `${start} on ${MONTHS[rule.month - 1]} ${rule.day}`;
  }
}
