import { amountToCents } from '../../../shared/money';
import { dueInstant, wallClock } from '../workorders/dates';

/** For comparing names: case and spacing do not matter. */
export const plain = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Several names in one cell. A comma only parts them when nothing clearer does. */
export function listOf(cell: string, isOne: (name: string) => boolean = () => false): string[] {
  if (isOne(cell)) return [cell];
  const parts = cell.split(/[;|\n]/.test(cell) ? /[;|\n]/ : ',').map((p) => p.trim()).filter(Boolean);
  return parts.filter((p, n) => parts.findIndex((q) => plain(q) === plain(p)) === n);
}

const TIME = String.raw`(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(?:([ap])\.?m\.?)?\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?`;
const YEAR_FIRST = new RegExp(String.raw`^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:(?:T|,?\s+)${TIME})?$`, 'i');
const YEAR_LAST = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:,?\s+${TIME})?$`, 'i');

export interface Moment {
  /** As a calendar and clock in the organization's time zone show it. */
  date: string;
  /** HH:MM, or null when only a date was given. */
  time: string | null;
  instant: Date;
}

const two = (n: number) => String(n).padStart(2, '0');

/** Null when it is not a date. Without a zone of its own it is read in `timeZone`. */
export function momentOf(text: string, dayFirst: boolean, timeZone: string): Moment | null {
  const first = YEAR_FIRST.exec(text);
  const last = first ? null : YEAR_LAST.exec(text);
  const m = first ?? last;
  if (!m) return null;
  const [, a, b, c, h, min, s, half, zone] = m;
  const year = first ? Number(a) : Number(c) + (c!.length === 2 ? 2000 : 0);
  const month = Number(first ? b : dayFirst ? b : a);
  const day = Number(first ? c : dayFirst ? a : b);
  const date = `${year}-${two(month)}-${two(day)}`;
  const real = new Date(`${date}T00:00:00Z`);
  // February 30 is read as March by some browsers and refused by others.
  if (year < 1970 || year > 2100 || Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== date) return null;
  if (h === undefined) return { date, time: null, instant: dueInstant(date, '00:00', timeZone) };
  let hour = Number(h);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
  }
  if (hour > 23 || Number(min) > 59 || Number(s ?? 0) > 59) return null;
  const time = `${two(hour)}:${min}`;
  if (!zone) return { date, time, instant: new Date(dueInstant(date, time, timeZone).getTime() + Number(s ?? 0) * 1000) };
  const offset = /^[+-]/.test(zone) ? zone.replace(/^(...):?(..)$/, '$1:$2') : 'Z';
  const instant = new Date(`${date}T${time}:${s ?? '00'}${offset}`);
  return Number.isNaN(instant.getTime()) ? null : { ...wallClock(instant, timeZone), instant };
}

/** "1h 30m", "1.5h", "1:30", "1:30:00" or minutes. Null when it is none of these. */
export function minutesOf(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (/^\d+$/.test(t)) return Number(t);
  const clock = /^(\d+):([0-5]\d)(?::[0-5]\d)?$/.exec(t);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const words = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/.exec(t);
  return words && t ? Math.round(Number(words[1] ?? 0) * 60) + Number(words[2] ?? 0) : null;
}

/** Null when it is not a number of 0 or more with at most three decimals. */
export function quantityOf(text: string): number | null {
  const t = text.replace(/\s/g, '');
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t)) return null;
  const n = Number(t.replaceAll(',', ''));
  return n <= 1_000_000_000 && Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-4 ? n : null;
}

/** Null when it is not an amount in whole cents. */
export function centsOf(text: string): number | null {
  const n = amountToCents(text);
  return n !== null && Number.isInteger(n) && n >= 0 && n <= 2_000_000_000 ? n : null;
}
