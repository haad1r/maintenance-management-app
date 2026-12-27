import { boolean, date, index, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { PLAN_MODES } from '../../../shared/contracts/plan';
import { PRIORITIES } from '../../../shared/contracts/workorder';
import type { PlanInterval, PlanTarget, Progress } from '../../../shared/planning';
import { recordColumns } from './base';

export const plans = pgTable(
  'plans',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    active: boolean('active').notNull().default(true),
    mode: text('mode', { enum: PLAN_MODES }).notNull().default('fixed'),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    horizonDays: integer('horizon_days').notNull().default(14),
    startDaysBefore: integer('start_days_before').notNull().default(0),
    priority: text('priority', { enum: PRIORITIES }).notNull().default('none'),
    estimatedMinutes: integer('estimated_minutes'),
    targets: jsonb('targets').$type<PlanTarget[]>().notNull(),
    intervals: jsonb('intervals').$type<PlanInterval[]>().notNull(),
    /** By target and interval. Changes as work is made and done, without a new version. */
    state: jsonb('state').$type<Record<string, Progress>>().notNull().default({}),
  },
  (t) => [index().on(t.organizationId)],
);
