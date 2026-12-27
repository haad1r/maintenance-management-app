import { bigserial, boolean, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './org';

/** Every email the app wants to send. */
export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id),
    to: text('to').notNull(),
    subject: text('subject').notNull(),
    text: text('text').notNull(),
    /** Holds a private link or message, so it is never shown to Administrators. */
    sensitive: boolean('sensitive').notNull().default(false),
    /**
     * `kept`: written while no email account was connected, and never sent later. Also what everything from before this column is.
     * `held`: not on the list of EMAIL_ONLY_TO.
     */
    status: text('status', { enum: ['kept', 'waiting', 'sent', 'failed', 'held'] }).notNull().default('kept'),
    attempts: integer('attempts').notNull().default(0),
    /** When it is tried next. While it is being sent, this is when another server may take over. */
    nextAt: timestamp('next_at', { withTimezone: true }),
    error: text('error').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [index().on(t.status, t.nextAt)],
);
