import { sql } from 'drizzle-orm';
import { type AnyPgColumn, boolean, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { ApprovalRule } from '../../../shared/purchasing';
import { users } from './auth';
import { roles } from './roles';
import { rotations } from './rotations';

export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  language: text('language').notNull().default('en'),
  currency: text('currency').notNull().default('USD'),
  dateFormat: text('date_format').notNull().default('MM/DD/YYYY'),
  timeZone: text('time_zone').notNull().default('America/New_York'),
  defaultVisibility: text('default_visibility', { enum: ['full', 'limited'] }).notNull().default('full'),
  allTeamEnabled: boolean('all_team_enabled').notNull().default(true),
  /** Switching it off hides the orders and keeps them. */
  purchaseOrdersEnabled: boolean('purchase_orders_enabled').notNull().default(false),
  /** The first that fits decides who approves a purchase order. */
  approvalRules: jsonb('approval_rules').$type<ApprovalRule[]>().notNull().default([]),
  /** A file id; not a database reference, because files already refer to organizations. */
  logoFileId: uuid('logo_file_id'),
  /** Of buttons and links, as #rrggbb. Null for the app's own. */
  colour: text('colour'),
  /** Below every email. */
  emailFooter: text('email_footer').notNull().default(''),
  /** After this long without anyone there, people sign in again. Null for never. */
  idleMinutes: integer('idle_minutes'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    roleId: uuid('role_id').notNull().references(() => roles.id),
    /** Null means the organization's default applies. */
    visibility: text('visibility', { enum: ['full', 'limited'] }),
    /** Null means the usual week. */
    rotationId: uuid('rotation_id').references((): AnyPgColumn => rotations.id),
    schedulable: boolean('schedulable').notNull().default(true),
    hourlyRateCents: integer('hourly_rate_cents'),
    status: text('status', { enum: ['active', 'deactivated'] }).notNull(),
    lastVisitAt: timestamp('last_visit_at', { withTimezone: true }),
    /** The id this had in the system it was imported from. */
    externalId: text('external_id'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.organizationId, t.userId), index().on(t.userId), uniqueIndex('memberships_external_id').on(t.organizationId, t.externalId).where(sql`external_id is not null`)],
);
