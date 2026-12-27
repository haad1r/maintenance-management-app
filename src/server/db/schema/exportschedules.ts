import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { EVERY, type ExportSettings } from '../../../shared/contracts/export';
import { users } from './auth';
import { organizations } from './org';

/** Exports that people are told about at a fixed time. */
export const exportSchedules = pgTable(
  'export_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    name: text('name').notNull(),
    settings: jsonb('settings').$type<ExportSettings>().notNull(),
    every: text('every', { enum: EVERY }).notNull(),
    /** 1 is Monday. */
    weekday: integer('weekday'),
    /** In shorter months, the last day. */
    monthDay: integer('month_day'),
    /** On the clock of the organization. */
    time: text('time').notNull(),
    recipientIds: uuid('recipient_ids').array().notNull(),
    active: boolean('active').notNull().default(true),
    nextAt: timestamp('next_at', { withTimezone: true }).notNull(),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  },
  (t) => [index().on(t.organizationId), index().on(t.nextAt)],
);
