import { sql } from 'drizzle-orm';
import { bigint, bigserial, boolean, index, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { organizations } from './org';
import { teams } from './teams';

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    kind: text('kind', { enum: ['all', 'team', 'direct', 'group'] }).notNull(),
    /** What there can be only one of: All Team, a team's, or that of two people. Groups have none. */
    key: text('key'),
    teamId: uuid('team_id').references(() => teams.id),
    name: text('name').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [unique().on(t.organizationId, t.key)],
);

/** Who is in a direct or group conversation. The others follow the organization and its teams. */
export const conversationMembers = pgTable(
  'conversation_members',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    conversationId: uuid('conversation_id').notNull().references(() => conversations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] }), index().on(t.userId)],
);

/** What each person has seen, and whether they want to be left alone. */
export const conversationStates = pgTable(
  'conversation_states',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    conversationId: uuid('conversation_id').notNull().references(() => conversations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    readSeq: bigint('read_seq', { mode: 'number' }).notNull().default(0),
    muted: boolean('muted').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] })],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Order; two messages can share a timestamp. */
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    conversationId: uuid('conversation_id').notNull().references(() => conversations.id),
    authorId: uuid('author_id').notNull().references(() => users.id),
    kind: text('kind', { enum: ['message', 'joined'] }).notNull().default('message'),
    body: text('body').notNull().default(''),
    mentions: uuid('mentions').array().notNull().default([]),
    parentId: uuid('parent_id').references((): AnyPgColumn => messages.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index().on(t.conversationId, t.seq),
    index().on(t.parentId),
    uniqueIndex('messages_joined_once').on(t.conversationId, t.authorId).where(sql`kind = 'joined'`),
  ],
);

/** The newest reply each person has seen in each thread. */
export const threadReads = pgTable(
  'thread_reads',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    messageId: uuid('message_id').notNull().references(() => messages.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);
