import { sql } from 'drizzle-orm';
import { boolean, date, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { organizations } from './org';
import { workorders } from './workorders';

/** Links that show one work order to someone without an account. Stopping ends one for good; sharing again makes another. */
export const shares = pgTable(
  'shares',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    workorderId: uuid('workorder_id').notNull().references(() => workorders.id),
    token: text('token').notNull().unique(),
    canUpdate: boolean('can_update').notNull(),
    /** The last day it works, in the organization's time zone. */
    expiresOn: date('expires_on'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex().on(t.workorderId).where(sql`${t.endedAt} is null`)],
);
