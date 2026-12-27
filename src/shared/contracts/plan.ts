import { z } from 'zod';
import { meterValue, period } from '../meters';
import { type PlanInterval, planProblems } from '../planning';
import { idList, longText, recordName, version, type RecordRef } from './common';
import type { PersonRef, TeamRef } from './people';
import type { NamedMeter } from './procedure';
import { calendarDate, PRIORITIES, type Priority, type WorkOrder } from './workorder';

/** By the calendar, or from when the work was last done. */
export const PLAN_MODES = ['fixed', 'floating'] as const;

const onlyOnce = (list: { id: string }[]) => new Set(list.map((x) => x.id)).size === list.length;
const target = z.object({
  id: z.uuid(),
  assetId: z.uuid().nullable().default(null),
  locationId: z.uuid().nullable().default(null),
  meterId: z.uuid().nullable().default(null),
  startReading: meterValue.nullable().default(null),
});
const interval = z.object({
  id: z.uuid(),
  title: z.string('Enter a title.').trim().min(1, 'Enter a title.').max(80, 'Use 80 characters or fewer.'),
  description: z.string().trim().max(5000).default(''),
  procedureId: z.uuid().nullable().default(null),
  time: period.nullable().default(null),
  usage: meterValue.refine((n) => n > 0, 'Enter more than 0.').nullable().default(null),
});
const days = (max: number) => z.number('Enter a number of days.').int('Enter whole days.').min(0, 'Enter 0 or more.').max(max, `Enter ${max} or less.`);
const fields = {
  name: recordName,
  description: longText,
  active: z.boolean(),
  mode: z.enum(PLAN_MODES),
  /** Counting starts here, so the first work comes one interval later. */
  startDate: calendarDate.refine((d) => d >= '2000-01-01', 'Choose a date from 2000 on.').refine((d) => d < '2100-01-01', 'Choose a date before 2100.'),
  /** How many days before it is due the work is made. */
  horizonDays: days(365),
  /** How many days before it is due the work starts. */
  startDaysBefore: days(365),
  priority: z.enum(PRIORITIES),
  estimatedMinutes: z.number('Enter a time such as 1h 30m.').int().min(0).max(1_000_000).nullable(),
  targets: z.array(target).min(1, 'Add at least one asset or location.').max(50, 'Add up to 50 assets and locations.').refine(onlyOnce, 'Two of these have the same id.'),
  intervals: z.array(interval).min(1, 'Add at least one set of tasks.').max(10, 'Add up to 10 sets of tasks.').refine(onlyOnce, 'Two of these have the same id.'),
  assigneeIds: idList,
  teamIds: idList,
  categoryIds: idList,
  vendorIds: idList,
};
export const createPlan = z.object(fields).partial().required({ name: true, startDate: true, targets: true, intervals: true }).superRefine((p, issues) => {
  for (const [path, message] of planProblems(p)) issues.addIssue({ code: 'custom', path: path.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k)), message });
});
export const updatePlan = z.object(fields).partial().extend({ version });

export interface Plan {
  id: string;
  name: string;
  description: string;
  active: boolean;
  mode: (typeof PLAN_MODES)[number];
  startDate: string;
  horizonDays: number;
  startDaysBefore: number;
  priority: Priority;
  estimatedMinutes: number | null;
  targets: { id: string; asset: RecordRef | null; location: RecordRef | null; meter: NamedMeter | null; startReading: number | null }[];
  intervals: (Omit<PlanInterval, 'procedureId'> & { procedure: RecordRef | null })[];
  assignees: PersonRef[];
  teams: TeamRef[];
  categories: WorkOrder['categories'];
  vendors: RecordRef[];
  /** The work that has not been made yet, soonest first. None while it is paused. */
  upcoming: { targetId: string; date: string; intervalIds: string[] }[];
  /** The readings at which work by usage comes due. */
  usage: { targetId: string; intervalId: string; at: number | null }[];
  /** Work that was made and is not done yet. */
  openWork: number;
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
