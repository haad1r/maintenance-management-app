import { sql } from 'drizzle-orm';
import { type AnyPgColumn, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { recordColumns } from './base';
import { customers } from './customers';

export const locations = pgTable(
  'locations',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    address: text('address').notNull().default(''),
    description: text('description').notNull().default(''),
    code: text('code'),
    customerId: uuid('customer_id').references(() => customers.id),
    parentId: uuid('parent_id').references((): AnyPgColumn => locations.id),
    /** The id this had in the system it was imported from. */
    externalId: text('external_id'),
  },
  (t) => [index().on(t.organizationId, t.parentId), index().on(t.customerId), uniqueIndex('locations_external_id').on(t.organizationId, t.externalId).where(sql`external_id is not null and deleted_at is null`)],
);
