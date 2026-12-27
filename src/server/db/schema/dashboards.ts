import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { DashboardCard } from '../../../shared/contracts/dashboard';
import { users } from './auth';
import { organizations } from './org';

/** Reports that someone put together on one page. Only the questions are kept, never the figures. */
export const dashboards = pgTable(
  'dashboards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    version: integer('version').notNull().default(1),
    title: text('title').notNull(),
    shared: boolean('shared').notNull().default(false),
    cards: jsonb('cards').$type<DashboardCard[]>().notNull().default([]),
  },
  (t) => [index().on(t.organizationId)],
);

export const dashboardViews = pgTable(
  'dashboard_views',
  {
    dashboardId: uuid('dashboard_id').notNull().references(() => dashboards.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.dashboardId, t.userId] })],
);
