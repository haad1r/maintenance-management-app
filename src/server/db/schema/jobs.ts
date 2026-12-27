import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** Which server does the work that happens by itself. It has to say again and again that it is still there. */
export const jobLeases = pgTable('job_leases', {
  name: text('name').primaryKey(),
  holder: text('holder').notNull(),
  until: timestamp('until', { withTimezone: true }).notNull(),
});
