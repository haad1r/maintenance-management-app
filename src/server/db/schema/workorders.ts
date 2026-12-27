import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { PRIORITIES, WORK_TYPES, WORKORDER_STATUSES } from '../../../shared/contracts/workorder';
import type { Recurrence } from '../../../shared/recurrence';
import { assets } from './assets';
import { users } from './auth';
import { automations } from './automations';
import { recordColumns } from './base';
import { customers } from './customers';
import { locations } from './locations';
import { organizations } from './org';
import { plans } from './plans';
import { procedureVersions } from './procedures';
import { templates } from './templates';

export const workorders = pgTable(
  'workorders',
  {
    ...recordColumns(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status', { enum: WORKORDER_STATUSES }).notNull().default('open'),
    priority: text('priority', { enum: PRIORITIES }).notNull().default('none'),
    workType: text('work_type', { enum: WORK_TYPES }).notNull().default('reactive'),
    locationId: uuid('location_id').references(() => locations.id),
    assetId: uuid('asset_id').references(() => assets.id),
    customerId: uuid('customer_id').references(() => customers.id),
    estimatedMinutes: integer('estimated_minutes'),
    dueDate: date('due_date', { mode: 'string' }),
    /** HH:MM */
    dueTime: text('due_time'),
    startDate: date('start_date', { mode: 'string' }),
    startTime: text('start_time'),
    recurrence: jsonb('recurrence').$type<Recurrence>(),
    /** The due date the pattern gave, when this one was moved to another date. The pattern goes on from here. */
    plannedDate: date('planned_date', { mode: 'string' }),
    /** Set on a sub-work order. A parent never has a parent of its own. */
    parentId: uuid('parent_id').references((): AnyPgColumn => workorders.id),
    /** The repeating work order this one follows. Unique, so each has at most one successor. */
    previousId: uuid('previous_id').unique().references((): AnyPgColumn => workorders.id),
    /** The questions to fill in, as they were when it got them. */
    procedureVersionId: uuid('procedure_version_id').references(() => procedureVersions.id),
    templateId: uuid('template_id').references(() => templates.id),
    /** The automation that made it. */
    automationId: uuid('automation_id').references(() => automations.id),
    /** The maintenance plan that made it, for which of its targets and sets of tasks, and the date the plan gave. */
    planId: uuid('plan_id').references(() => plans.id),
    planTargetId: uuid('plan_target_id'),
    planIntervals: jsonb('plan_intervals').$type<string[]>(),
    planDue: date('plan_due', { mode: 'string' }),
    /** A reading made it due, or due sooner. Other tasks of the plan then keep their own dates. */
    planByUsage: boolean('plan_by_usage').notNull().default(false),
    /** The plan has counted on from this one, which happens the first time it is done. */
    planSettled: boolean('plan_settled').notNull().default(false),
    /** Made because of an answer on this other work order. Without a field, because of the score. */
    correctiveOf: uuid('corrective_of').references((): AnyPgColumn => workorders.id),
    correctiveField: text('corrective_field'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedBy: uuid('completed_by').references(() => users.id),
    /** The id this had in the system it was imported from. */
    externalId: text('external_id'),
  },
  (t) => [
    uniqueIndex('workorders_number').on(t.organizationId, t.number),
    uniqueIndex('workorders_external_id').on(t.organizationId, t.externalId).where(sql`external_id is not null`),
    index().on(t.organizationId, t.status, t.dueDate),
    index().on(t.locationId),
    index().on(t.assetId),
    index().on(t.customerId),
    index().on(t.parentId),
    index().on(t.procedureVersionId),
    index().on(t.correctiveOf),
    index().on(t.templateId),
    index().on(t.planId),
  ],
);

/** The last work order number given out in each organization. */
export const workorderCounters = pgTable('workorder_counters', {
  organizationId: uuid('organization_id').primaryKey().references(() => organizations.id),
  last: integer('last').notNull(),
});
