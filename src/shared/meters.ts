import { z } from 'zod';
import { addDays } from './recurrence';

const isFine = (n: number) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-4;
const LARGEST = 10_000_000_000;
/** Below zero as well, such as for a freezer. */
export const meterValue = z.number('Enter a number.').min(-LARGEST, 'This number is too small.').max(LARGEST, 'This number is too large.').refine(isFine, 'Use three decimals or fewer.');
/** For example 1,204.5 hours. */
export const valueText = (value: number, unit: string): string => `${value.toLocaleString('en-US', { maximumFractionDigits: 3 })} ${unit}`;

export const PERIOD_UNITS = ['day', 'week', 'month', 'year'] as const;
export type PeriodUnit = (typeof PERIOD_UNITS)[number];
/** Such as every two weeks. */
export const period = z.object({ every: z.number('Enter a number.').int('Enter a whole number.').min(1, 'Enter 1 or more.').max(999, 'Enter 999 or less.'), unit: z.enum(PERIOD_UNITS) });
export type Period = z.output<typeof period>;

export const inWords = ({ every, unit }: Period): string => (every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`);

/** The 31st of a shorter month is its last day. */
export function addUnits(date: string, n: number, unit: PeriodUnit): string {
  if (unit === 'day' || unit === 'week') return addDays(date, unit === 'day' ? n : 7 * n);
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const months = month - 1 + (unit === 'month' ? n : 12 * n);
  const last = new Date(Date.UTC(year, months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, months, Math.min(day, last))).toISOString().slice(0, 10);
}

/** The day a meter should be read again. */
export const readingDue = (frequency: Period | null, last: string): string | null => frequency && addUnits(last, frequency.every, frequency.unit);

/** Offered for a new meter. Others can be typed. */
export const COMMON_UNITS = ['hours', 'cycles', 'miles', 'kilometers', '°F', '°C', 'psi', 'bar', 'kWh', 'amps', 'volts', 'gallons', 'liters', 'cubic feet', 'percent', 'inches'];
