import { addDays, daysBetween } from './recurrence';

/** Working days that come round again, counted from a day. Each number is the minutes worked on that day of the cycle. */
export interface Cycle {
  startDate: string;
  minutes: number[];
}
/** For those without a rotation: Monday to Friday, eight hours. The day is a Monday. */
export const USUAL: Cycle = { startDate: '2024-01-01', minutes: [480, 480, 480, 480, 480, 0, 0] };

/** How many minutes someone works on this day. The cycle also runs back from its start. */
export function capacityOn(cycle: Cycle | null, date: string): number {
  const { startDate, minutes } = cycle ?? USUAL;
  const n = minutes.length;
  return minutes[((daysBetween(startDate, date) % n) + n) % n]!;
}

/** Work planned over more days than this is laid over the last of them. */
const LONGEST = 366;

/** Shares the estimate equally among its people, in whole minutes that add up to it. */
export function shares(estimatedMinutes: number | null, people: number): number[] {
  const total = estimatedMinutes ?? 0;
  const each = Math.floor(total / people);
  return Array.from({ length: people }, (_, i) => each + (i < total % people ? 1 : 0));
}

/** Lays one person's share over their working days from start to due, longer days taking more. Without a start, or a working day, all of it is on the due day. */
export function layOut(share: number, { startDate, dueDate }: { startDate: string | null; dueDate: string | null }, cycle: Cycle | null): { date: string; minutes: number }[] {
  if (!dueDate) return [];
  const days: { date: string; capacity: number }[] = [];
  if (startDate && startDate < dueDate) {
    for (let back = Math.min(daysBetween(startDate, dueDate), LONGEST); back >= 0; back--) {
      const date = addDays(dueDate, -back);
      const capacity = capacityOn(cycle, date);
      if (capacity > 0) days.push({ date, capacity });
    }
  }
  if (!days.length) return [{ date: dueDate, minutes: share }];
  const all = days.reduce((sum, d) => sum + d.capacity, 0);
  let gone = 0;
  let given = 0;
  return days.map(({ date, capacity }) => {
    gone += capacity;
    const until = Math.round((share * gone) / all);
    const minutes = until - given;
    given = until;
    return { date, minutes };
  });
}
