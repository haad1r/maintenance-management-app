import { type AnyPgColumn, date, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { organizations } from './org';

// The columns of `recordColumns`, written out: memberships point here, and base.ts needs org.ts to be loaded first.
export const rotations = pgTable('rotations', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references((): AnyPgColumn => organizations.id),
  createdBy: uuid('created_by').references(() => users.id),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  name: text('name').notNull(),
  /** The first day of a cycle. */
  startDate: date('start_date', { mode: 'string' }).notNull(),
  /** Minutes worked on each day of the cycle. */
  minutes: jsonb('minutes').$type<number[]>().notNull(),
});
