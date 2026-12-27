import { boolean, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import type { PortalFields } from '../../../shared/contracts/portal';
import { recordColumns } from './base';
import { customers } from './customers';
import { locations } from './locations';

/** Public pages where anyone with the link can ask for work. */
export const portals = pgTable(
  'portals',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    welcome: text('welcome').notNull().default(''),
    token: text('token').notNull().unique(),
    enabled: boolean('enabled').notNull().default(true),
    fields: jsonb('fields').$type<PortalFields>().notNull(),
    locationId: uuid('location_id').references(() => locations.id),
    /** Offers only their places, and marks what comes of it as theirs. */
    customerId: uuid('customer_id').references(() => customers.id),
    contactEmailOnly: boolean('contact_email_only').notNull().default(false),
    emailUpdates: boolean('email_updates').notNull().default(true),
    supportContact: text('support_contact').notNull().default(''),
  },
  (t) => [index().on(t.organizationId)],
);
