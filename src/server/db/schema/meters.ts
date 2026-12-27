import { bigserial, date, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Period } from '../../../shared/meters';
import { assets } from './assets';
import { users } from './auth';
import { quantity, recordColumns } from './base';
import { locations } from './locations';
import { organizations } from './org';
import { workorders } from './workorders';

export const meters = pgTable(
  'meters',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    unit: text('unit').notNull(),
    assetId: uuid('asset_id').references(() => assets.id),
    locationId: uuid('location_id').references(() => locations.id),
    frequency: jsonb('frequency').$type<Period>(),
    /** These three follow from the readings and the frequency. Only `settleMeter` changes them. */
    lastValue: quantity('last_value'),
    lastAt: timestamp('last_at', { withTimezone: true }),
    nextDue: date('next_due'),
  },
  (t) => [index().on(t.organizationId), index().on(t.assetId), index().on(t.locationId)],
);

export const meterReadings = pgTable(
  'meter_readings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Which came later, of two taken at the same moment. */
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    meterId: uuid('meter_id').notNull().references(() => meters.id),
    value: quantity('value').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    note: text('note').notNull().default(''),
    by: uuid('by').references(() => users.id),
    /** Where it was recorded, when it answers a field of a procedure. */
    workorderId: uuid('workorder_id').references(() => workorders.id),
    fieldId: text('field_id'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index().on(t.meterId, t.at), index().on(t.workorderId)],
);
