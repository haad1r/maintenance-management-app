import { sql } from 'drizzle-orm';
import { type AnyPgColumn, bigserial, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { ASSET_STATUSES, CRITICALITIES, DOWNTIME_TYPES } from '../../../shared/contracts/asset';
import { users } from './auth';
import { recordColumns } from './base';
import { customers } from './customers';
import { locations } from './locations';
import { organizations } from './org';

export const assets = pgTable(
  'assets',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    types: text('types').array().notNull(),
    locationId: uuid('location_id').references(() => locations.id),
    customerId: uuid('customer_id').references(() => customers.id),
    criticality: text('criticality', { enum: CRITICALITIES }),
    description: text('description').notNull().default(''),
    year: integer('year'),
    manufacturer: text('manufacturer').notNull().default(''),
    model: text('model').notNull().default(''),
    serialNumber: text('serial_number').notNull().default(''),
    code: text('code'),
    parentId: uuid('parent_id').references((): AnyPgColumn => assets.id),
    /** The latest status event, kept here for lists and filters. */
    status: text('status', { enum: ASSET_STATUSES }).notNull().default('online'),
    downtimeType: text('downtime_type', { enum: DOWNTIME_TYPES }),
    downtimeReason: text('downtime_reason'),
    /** The id this had in the system it was imported from. */
    externalId: text('external_id'),
  },
  (t) => [index().on(t.organizationId, t.parentId), index().on(t.locationId), index().on(t.customerId), uniqueIndex('assets_external_id').on(t.organizationId, t.externalId).where(sql`external_id is not null and deleted_at is null`)],
);

export const assetStatusEvents = pgTable(
  'asset_status_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    assetId: uuid('asset_id').notNull().references(() => assets.id),
    status: text('status', { enum: ASSET_STATUSES }).notNull(),
    downtimeType: text('downtime_type', { enum: DOWNTIME_TYPES }),
    reason: text('reason'),
    note: text('note').notNull().default(''),
    at: timestamp('at', { withTimezone: true }).notNull(),
    by: uuid('by').references(() => users.id),
  },
  (t) => [index().on(t.assetId, t.id)],
);
