import { boolean, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { Item } from '../../../shared/procedure';
import { users } from './auth';
import { recordColumns } from './base';
import { organizations } from './org';

export const procedures = pgTable(
  'procedures',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** As its author wrote them. Work orders use a published version. */
    items: jsonb('items').$type<Item[]>().notNull().default([]),
    /** Counting those of nested procedures, once published. */
    fieldCount: integer('field_count').notNull().default(0),
    scoring: boolean('scoring').notNull().default(false),
    goal: integer('goal'),
    /** Null for a draft. */
    publishedVersion: integer('published_version'),
    /** Set on one that a maintenance plan put together from several. Those are not in the library. */
    madeFor: text('made_for'),
  },
  (t) => [index().on(t.organizationId), index().on(t.madeFor)],
);

/** Never changed once made, so work orders keep the questions they were given. */
export const procedureVersions = pgTable(
  'procedure_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    procedureId: uuid('procedure_id').notNull().references(() => procedures.id),
    number: integer('number').notNull(),
    /** With nested procedures written out. */
    items: jsonb('items').$type<Item[]>().notNull(),
    scoring: boolean('scoring').notNull(),
    goal: integer('goal'),
    publishedBy: uuid('published_by').references(() => users.id),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  },
  (t) => [unique().on(t.procedureId, t.number)],
);
