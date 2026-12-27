import { bigserial, boolean, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { NOTIFICATION_TYPES } from '../../../shared/contracts/notification';
import { users } from './auth';
import { organizations } from './org';

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Order; two can share a timestamp. */
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    type: text('type', { enum: NOTIFICATION_TYPES }).notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    /** Someone outside the organization, by the name they gave. */
    guest: text('guest'),
    subjectType: text('subject_type', { enum: ['workorder', 'request', 'conversation', 'part', 'purchaseorder', 'meter', 'quote'] }).notNull(),
    subjectId: uuid('subject_id').notNull(),
    title: text('title').notNull(),
    number: integer('number'),
    detail: text('detail').notNull().default(''),
    path: text('path').notNull(),
    /** The comment or message it quotes, so that taking those words back takes them back here too. */
    sourceId: uuid('source_id'),
    /** Off for those who only want an email; kept so that a reminder is not repeated. */
    inApp: boolean('in_app').notNull(),
    /** The due date a reminder was for, so each comes once. */
    occasion: text('occasion'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (t) => [
    index().on(t.organizationId, t.userId, t.seq),
    index().on(t.subjectId, t.userId),
    index().on(t.sourceId),
    // Those without an occasion never clash.
    uniqueIndex('notifications_once').on(t.userId, t.type, t.subjectId, t.occasion),
  ],
);

/** Only what someone changed; the rest is as in the code. */
export const notificationSettings = pgTable(
  'notification_settings',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    type: text('type', { enum: NOTIFICATION_TYPES }).notNull(),
    app: boolean('app').notNull(),
    email: boolean('email').notNull(),
    /** On the phones that are connected. */
    push: boolean('push').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.type] })],
);
