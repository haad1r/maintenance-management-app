import { TZDate } from '@date-fns/tz';
import { useMe } from './api';

/** Dates and times as an organization writes them, on its own clock. */
export const useFormat = () => formatsOf(useMe().organization);

/** Amounts in the organization's currency, from whole cents. */
export const useMoney = () => moneyIn(useMe().organization.currency);

export function moneyIn(currency: string) {
  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency });
  return (cents: number) => format.format(cents / 100);
}

export function formatsOf({ timeZone, dateFormat }: { timeZone: string; dateFormat: string }) {
  /** A calendar date such as 2026-12-15. */
  const day = (date: string) => {
    const [y = '', m = '', d = ''] = date.split('-');
    return dateFormat.replace('YYYY', y).replace('MM', m).replace('DD', d);
  };
  /** A clock time such as 15:40. */
  const time = (clock: string) => {
    const [h = 0, m = 0] = clock.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };
  const local = (at: string | Date) => new TZDate(new Date(at).getTime(), timeZone).toISOString();
  return {
    day,
    time,
    dayOf: (at: string | Date) => day(local(at).slice(0, 10)),
    dateTime: (at: string | Date) => `${day(local(at).slice(0, 10))}, ${time(local(at).slice(11, 16))}`,
    /** The date and clock time of a moment, for a form. */
    partsOf: (at: string | Date) => ({ date: local(at).slice(0, 10), time: local(at).slice(11, 16) }),
    /** The moment a clock there shows this. */
    instant: (date: string, clock: string) => {
      const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
      const [h = 0, min = 0] = clock.split(':').map(Number);
      return new Date(new TZDate(y, m - 1, d, h, min, timeZone).getTime()).toISOString();
    },
    today: () => local(new Date()).slice(0, 10),
  };
}
