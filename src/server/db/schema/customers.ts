import { index, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import type { VendorContact } from '../../../shared/contracts/vendor';
import { recordColumns } from './base';

/** Those the work is done for. Their locations, assets, work orders and portals point here. */
export const customers = pgTable(
  'customers',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    notes: text('notes').notNull().default(''),
    contacts: jsonb('contacts').$type<VendorContact[]>().notNull(),
  },
  (t) => [index().on(t.organizationId)],
);
