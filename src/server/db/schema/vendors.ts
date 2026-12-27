import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import type { VendorContact } from '../../../shared/contracts/vendor';
import { recordColumns } from './base';

export const vendors = pgTable(
  'vendors',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    colour: text('colour').notNull().default('blue'),
    description: text('description').notNull().default(''),
    types: text('types').array().notNull(),
    contacts: jsonb('contacts').$type<VendorContact[]>().notNull(),
    /** The id this had in the system it was imported from. */
    externalId: text('external_id'),
  },
  (t) => [index().on(t.organizationId), uniqueIndex('vendors_external_id').on(t.organizationId, t.externalId).where(sql`external_id is not null and deleted_at is null`)],
);
