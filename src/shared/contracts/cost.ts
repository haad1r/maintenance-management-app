import { z } from 'zod';
import { cents, type RecordRef } from './common';
import { someQuantity } from './part';
import type { PersonRef } from './people';
import { calendarDate } from './workorder';

export const TIME_TYPES = ['work', 'travel', 'other'] as const;
export type TimeType = (typeof TIME_TYPES)[number];

const note = z.string().trim().max(500, 'Use 500 characters or fewer.');
const time = {
  /** Whoever is asking, when left out. */
  userId: z.uuid('Choose a person.'),
  type: z.enum(TIME_TYPES),
  workedOn: calendarDate,
  minutes: z.number('Enter a time such as 1h 30m.').int('Enter whole minutes.').min(1, 'Enter at least one minute.').max(100_000, 'This time is too long.'),
  /** For one hour. The person's own rate when left out. */
  rateCents: cents,
  note,
};
export const addTime = z.object(time).partial().required({ minutes: true });
export const changeTime = z.object(time).partial();
export const stopTimer = z.object({ userId: z.uuid().optional() });

const use = { partId: z.uuid('Choose a part.'), locationId: z.uuid('Choose a location.'), quantity: someQuantity };
export const addPartUse = z.object(use);
export const changePartUse = z.object(use).omit({ partId: true }).partial();

const other = { description: z.string().trim().min(1, 'Enter what it was for.').max(250, 'Use 250 characters or fewer.'), amountCents: cents, vendorId: z.uuid().nullable() };
export const addOtherCost = z.object(other).partial({ vendorId: true });
export const changeOtherCost = z.object(other).partial();

// Every amount below is null for those who may not see costs.
export interface TimeEntry {
  id: string;
  person: PersonRef | null;
  type: TimeType;
  /** The day it began, in the organization's time zone. */
  workedOn: string;
  /** Null while the timer runs. */
  minutes: number | null;
  running: boolean;
  startedAt: string | Date | null;
  rateCents: number | null;
  costCents: number | null;
  note: string;
}
export interface PartUse {
  id: string;
  part: RecordRef;
  location: RecordRef;
  quantity: number;
  /** As it was when the part was used. */
  unitCostCents: number | null;
  costCents: number | null;
  by: PersonRef | null;
}
export interface OtherCost {
  id: string;
  description: string;
  amountCents: number | null;
  vendor: RecordRef | null;
  by: PersonRef | null;
}
export interface WorkOrderCosts {
  time: TimeEntry[];
  parts: PartUse[];
  other: OtherCost[];
  totals: { minutes: number; labourCents: number | null; partsCents: number | null; otherCents: number | null; totalCents: number | null };
}
/** `left` is how many the records say are still there. Below zero means they need a count. */
export interface UsedPart {
  id: string;
  left: number;
}
