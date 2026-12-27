import { TZDate } from '@date-fns/tz';

/** When something stops being on time. Without a time, that is the end of the day. */
export function dueInstant(dueDate: string, dueTime: string | null, timeZone: string): Date {
  const [year, month, day] = dueDate.split('-').map(Number) as [number, number, number];
  const [hour, minute] = (dueTime ?? '00:00').split(':').map(Number) as [number, number];
  return new Date(new TZDate(year, month - 1, dueTime ? day : day + 1, hour, minute, timeZone).getTime());
}

export function isOverdue(wo: { dueDate: string | null; dueTime: string | null; status: string }, now: Date, timeZone: string): boolean {
  return wo.status !== 'done' && wo.dueDate !== null && now >= dueInstant(wo.dueDate, wo.dueTime, timeZone);
}

/** Today's date and the time now, as a clock on the wall there shows them. */
export function wallClock(now: Date, timeZone: string): { date: string; time: string } {
  const iso = new TZDate(now.getTime(), timeZone).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
