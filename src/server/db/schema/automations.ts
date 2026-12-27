import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { Condition, Trigger } from '../../../shared/automation';
import { type Action, type ActionResult, RUN_OUTCOMES } from '../../../shared/contracts/automation';
import { recordColumns } from './base';
import { meterReadings } from './meters';
import { organizations } from './org';

export const automations = pgTable(
  'automations',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    enabled: boolean('enabled').notNull().default(true),
    triggers: jsonb('triggers').$type<Trigger[]>().notNull(),
    conditions: jsonb('conditions').$type<Condition[]>().notNull().default([]),
    actions: jsonb('actions').$type<Action[]>().notNull(),
    throttleHours: integer('throttle_hours'),
  },
  (t) => [index().on(t.organizationId)],
);

/** What came of a reading that set an automation off. */
export const automationRuns = pgTable(
  'automation_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    automationId: uuid('automation_id').notNull().references(() => automations.id),
    readingId: uuid('reading_id').notNull().references(() => meterReadings.id),
    at: timestamp('at', { withTimezone: true }).notNull(),
    outcome: text('outcome', { enum: RUN_OUTCOMES }).notNull(),
    reason: text('reason').notNull().default(''),
    results: jsonb('results').$type<ActionResult[]>().notNull().default([]),
  },
  // One per reading, however often that is corrected.
  (t) => [uniqueIndex('automation_runs_once').on(t.automationId, t.readingId), index().on(t.automationId, t.at)],
);
