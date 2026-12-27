import type { AssetStatus } from './contracts/asset';

/** What a reading is compared with. */
export const TRIGGER_KINDS = ['any', 'above', 'below', 'between', 'outside'] as const;
export interface Trigger {
  meterId: string;
  when: (typeof TRIGGER_KINDS)[number];
  /** The limit, or the lower of two. */
  value: number | null;
  upTo: number | null;
}
export type Condition =
  | { kind: 'asset_status'; is: AssetStatus['status'][] }
  /** Weekdays count from Sunday (0). Up to an earlier time means over midnight, and to the same time means all day. */
  | { kind: 'hours'; weekdays: number[]; from: string; to: string };

/** What holds at the moment of a reading. */
export interface Moment {
  assetStatus: AssetStatus['status'] | null;
  weekday: number;
  /** HH:MM */
  time: string;
}

export function matches({ when, value, upTo }: Trigger, reading: number): boolean {
  switch (when) {
    case 'any': return true;
    case 'above': return reading > value!;
    case 'below': return reading < value!;
    case 'between': return reading >= value! && reading <= upTo!;
    case 'outside': return reading < value! || reading > upTo!;
  }
}

export function holds(c: Condition, { assetStatus, weekday, time }: Moment): boolean {
  if (c.kind === 'asset_status') return assetStatus !== null && c.is.includes(assetStatus);
  const on = (day: number) => c.weekdays.includes((day + 7) % 7);
  if (c.from === c.to) return on(weekday);
  if (c.from < c.to) return on(weekday) && time >= c.from && time < c.to;
  return (on(weekday) && time >= c.from) || (on(weekday - 1) && time < c.to);
}
