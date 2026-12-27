import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Filter } from '../../../shared/filters';
import { users } from './auth';
import { organizations } from './org';

export const savedFilters = pgTable(
  'saved_filters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    page: text('page').notNull(),
    name: text('name').notNull(),
    filters: jsonb('filters').$type<Filter[]>().notNull(),
    sort: text('sort'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId, t.userId, t.page)],
);
