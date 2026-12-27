import { z } from 'zod';
import { version } from './common';
import type { PersonRef } from './people';
import { calendarDate, type WorkOrder, type WorkOrderStatus } from './workorder';

const fields = {
  name: z.string().trim().min(1, 'Enter a name.').max(80),
  startDate: calendarDate,
  minutes: z
    .array(z.number('Enter a time such as 8h.').int('Enter a time such as 8h.').min(0, 'Enter a time such as 8h.').max(1440, 'A day has 24 hours.'))
    .min(1, 'Add at least one day.')
    .max(30, 'Use 30 days or fewer.')
    .refine((l) => l.some((m) => m > 0), 'At least one day must have working hours.'),
  /** Someone can have one rotation. Adding them here takes them out of another. */
  memberIds: z.array(z.uuid()).max(500).transform((l) => [...new Set(l)]),
};
export const createRotation = z.object({ ...fields, memberIds: fields.memberIds.default([]) });
export const updateRotation = z.object(fields).partial().extend({ version });

export interface Rotation {
  id: string;
  name: string;
  startDate: string;
  minutes: number[];
  members: PersonRef[];
  version: number;
}

const people = z.string().max(4000).optional().transform((s) => (s ? s.split(',') : [])).pipe(z.array(z.uuid()).max(100));
/** Any day of the week that is wanted. */
export const workloadQuery = z.object({ on: calendarDate, people });

export interface WorkloadDay {
  date: string;
  capacityMinutes: number;
  plannedMinutes: number;
  work: { id: string; minutes: number }[];
}
export interface WorkloadPage {
  from: string;
  to: string;
  people: { person: PersonRef; days: WorkloadDay[] }[];
  /** All that is planned for them this week. */
  work: WorkOrder[];
  /** More than `work` when there is too much to show. */
  total: number;
  counts: Record<WorkOrderStatus, number>;
  /** Not done, and without a day, without a person, or overdue. */
  unscheduled: number;
}
