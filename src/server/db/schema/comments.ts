import { bigint, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { activity } from './activity';
import { users } from './auth';
import { organizations } from './org';
import { shares } from './shares';
import { workorders } from './workorders';

export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    workorderId: uuid('workorder_id').notNull().references(() => workorders.id),
    /** Empty when an outsider wrote it; the history has the name they gave. */
    authorId: uuid('author_id').references(() => users.id),
    /** The shared link that also shows it. Empty for comments that stay inside. */
    shareId: uuid('share_id').references(() => shares.id),
    /** The comment's place in the feed. */
    activitySeq: bigint('activity_seq', { mode: 'number' }).notNull().references(() => activity.seq),
    body: text('body').notNull(),
    mentions: uuid('mentions').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index().on(t.workorderId), index().on(t.activitySeq), index().on(t.shareId)],
);

/** The newest feed entry each person has seen on each work order. */
export const workorderReads = pgTable(
  'workorder_reads',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    workorderId: uuid('workorder_id').notNull().references(() => workorders.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workorderId, t.userId] })],
);
