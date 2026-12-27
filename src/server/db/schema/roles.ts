import { type AnyPgColumn, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Permission, RolePreset } from '../../../shared/permissions';
import { organizations } from './org';

export const roles = pgTable(
  'roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references((): AnyPgColumn => organizations.id),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** Set on the three built-in roles, whose permissions come from code. */
    preset: text('preset').$type<RolePreset>(),
    permissions: text('permissions').array().$type<Permission[]>().notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index().on(t.organizationId)],
);
