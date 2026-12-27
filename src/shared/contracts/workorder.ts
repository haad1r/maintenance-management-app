import { z } from 'zod';
import type { Answer, Item } from '../procedure';
import { recurrenceRule, type Recurrence } from '../recurrence';
import type { AssetStatus, CRITICALITIES } from './asset';
import { idList, longText, version, type FileRef, type RecordRef } from './common';
import { plannedPartList, type PlannedPart } from './part';
import type { PersonRef, TeamRef } from './people';
import type { Named } from './procedure';

export const WORKORDER_STATUSES = ['open', 'on_hold', 'in_progress', 'done'] as const;
export const PRIORITIES = ['none', 'low', 'medium', 'high'] as const;
export const WORK_TYPES = ['reactive', 'preventive', 'other'] as const;
/** Whether the planned parts are there. */
export const PART_AVAILABILITY = ['available', 'missing', 'none'] as const;
export type WorkOrderStatus = (typeof WORKORDER_STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type WorkType = (typeof WORK_TYPES)[number];

export const calendarDate = z.iso.date('Enter a valid date.');
const time = z.iso.time({ precision: -1, message: 'Enter a valid time.' });

const fields = {
  title: z.string().trim().min(1, 'Enter a title.').max(250),
  description: longText,
  priority: z.enum(PRIORITIES),
  workType: z.enum(WORK_TYPES),
  locationId: z.uuid().nullable(),
  assetId: z.uuid().nullable(),
  assigneeIds: idList,
  teamIds: idList,
  estimatedMinutes: z.number('Enter a time such as 1h 30m.').int().min(0).max(1_000_000).nullable(),
  dueDate: calendarDate.nullable(),
  dueTime: time.nullable(),
  startDate: calendarDate.nullable(),
  startTime: time.nullable(),
  recurrence: recurrenceRule.nullable(),
  categoryIds: idList,
  vendorIds: idList,
  /** Left out, it is whoever asked, or whose asset or location it is. */
  customerId: z.uuid().nullable(),
  procedureId: z.uuid().nullable(),
  parts: plannedPartList,
  pictures: idList,
  files: idList,
};
export const createWorkOrder = z.object(fields).partial().required({ title: true }).extend({
  parentId: z.uuid().optional(),
  /** Fills in what is not given here, and says what must be. */
  templateId: z.uuid().optional(),
  /** Approves this request. */
  requestId: z.uuid().optional(),
  /** What the customer agreed to, through this approved quote. */
  quoteId: z.uuid().optional(),
  /** The work order whose answer, or score when there is no field, made this necessary. */
  correctiveOf: z.object({ workOrderId: z.uuid(), fieldId: z.string().max(400).nullable() }).optional(),
});
export const updateWorkOrder = z.object(fields).partial().extend({ version });
export const answerField = z.object({ value: z.union([z.boolean(), z.number(), z.string(), z.array(z.string()), z.null()]) });
export const setWorkOrderStatus = z.object({ status: z.enum(WORKORDER_STATUSES) });

const ids = z.array(z.uuid()).min(1).max(100, 'Change up to 100 at a time.').transform((l) => [...new Set(l)]);
const { priority, assigneeIds, teamIds, dueDate, dueTime } = fields;
export const bulkWorkOrders = z.union([
  z.object({ ids, delete: z.literal(true) }).strict(),
  z
    .object({ ids, change: z.object({ status: z.enum(WORKORDER_STATUSES), priority, assigneeIds, teamIds, dueDate, dueTime }).partial().strict() })
    .strict(),
]);

const DAY_MS = 86_400_000;
export const calendarRange = z
  .object({ from: calendarDate, to: calendarDate })
  .refine((r) => r.from <= r.to && Date.parse(r.to) - Date.parse(r.from) <= 62 * DAY_MS, 'Choose up to two months.');

const YEAR_AND_A_BIT = 400 * DAY_MS;
export const historyQuery = z
  .object({ subjectType: z.enum(['location', 'asset', 'category', 'vendor', 'procedure', 'customer']), subjectId: z.uuid(), from: calendarDate, to: calendarDate })
  .refine((r) => r.from <= r.to && Date.parse(r.to) - Date.parse(r.from) <= YEAR_AND_A_BIT, 'Choose up to one year.');
export interface HistoryWeek {
  /** The Monday it starts on. */
  start: string;
  created: number;
  completed: number;
}

/** Another work order, as listed on its parent or sub. */
export interface WorkOrderRef {
  id: string;
  number: number;
  title: string;
  status: WorkOrderStatus;
}
export interface WorkOrder {
  id: string;
  number: number;
  title: string;
  description: string;
  status: WorkOrderStatus;
  priority: Priority;
  workType: WorkType;
  location: RecordRef | null;
  asset: (RecordRef & { status: AssetStatus['status']; criticality: (typeof CRITICALITIES)[number] | null }) | null;
  assignees: PersonRef[];
  teams: TeamRef[];
  estimatedMinutes: number | null;
  /** A calendar date in the organization's time zone, not a moment. */
  dueDate: string | null;
  dueTime: string | null;
  startDate: string | null;
  startTime: string | null;
  recurrence: Recurrence | null;
  /** The work order that followed when this repeating one was finished. */
  next: { id: string; number: number } | null;
  /** The request it was made for, and who asked. */
  request: { id: string; number: number; by: string } | null;
  /** The quote it was made from. */
  quote: { id: string; number: number } | null;
  /** The one whose procedure led to this. */
  correctiveOf: WorkOrderRef | null;
  procedure: (RecordRef & { version: number }) | null;
  /** What it was made from. */
  template: RecordRef | null;
  /** What made it, when nobody did. */
  automation: RecordRef | null;
  /** The maintenance plan it belongs to. */
  plan: RecordRef | null;
  parent: WorkOrderRef | null;
  subs: WorkOrderRef[];
  overdue: boolean;
  unread: boolean;
  /** Someone outside can see it now. */
  shared: boolean;
  categories: (RecordRef & { icon: string; colour: string })[];
  vendors: RecordRef[];
  customer: RecordRef | null;
  /** What it is expected to need. What was really used is with the costs. */
  parts: PlannedPart[];
  /** Whether enough of those are there. Null when none are planned. */
  partsAvailable: boolean | null;
  pictures: FileRef[];
  files: FileRef[];
  createdBy: PersonRef | null;
  completedAt: string | Date | null;
  completedBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
export interface GivenAnswer {
  value: Exclude<Answer, null>;
  files: FileRef[];
  by: PersonRef | null;
  at: string | Date;
}
/** A work order's procedure with what has been filled in. */
export interface FilledProcedure extends Named, RecordRef {
  version: number;
  items: Item[];
  scoring: boolean;
  goal: number | null;
  /** By field. */
  answers: Record<string, GivenAnswer>;
  correctives: (WorkOrderRef & { fieldId: string | null })[];
}
/** A repeat that does not exist yet; `id` and `number` are those of the current one. */
export interface FutureWorkOrder {
  id: string;
  number: number;
  title: string;
  priority: Priority;
  dueDate: string;
  dueTime: string | null;
}
export interface CalendarPage {
  items: WorkOrder[];
  total: number;
  future: FutureWorkOrder[];
}
export type TodoGroupKey = 'assigned_to_me' | 'created_by_me' | 'all_open' | 'done';
export interface TodoGroup {
  key: TodoGroupKey;
  total: number;
  items: WorkOrder[];
}
export interface BulkResult {
  id: string;
  ok: boolean;
  message?: string;
}
