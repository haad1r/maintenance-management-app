import { sql } from 'drizzle-orm';
import { bigserial, date, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { TIME_TYPES } from '../../../shared/contracts/cost';
import { users } from './auth';
import { quantity } from './base';
import { locations } from './locations';
import { organizations } from './org';
import { parts } from './parts';
import { vendors } from './vendors';
import { workorders } from './workorders';

/** Parts that a work order or a template expects to need. Nothing leaves the stock for them. */
export const plannedParts = pgTable(
  'planned_parts',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    /** The work order or template. */
    ownerId: uuid('owner_id').notNull(),
    partId: uuid('part_id').notNull().references(() => parts.id),
    /** Null means wherever there are some. */
    locationId: uuid('location_id').references(() => locations.id),
    quantity: quantity('quantity').notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.partId] }), index().on(t.partId)],
);

const entryColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  /** Order; two can share a timestamp. */
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  workorderId: uuid('workorder_id').notNull().references(() => workorders.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const timeEntries = pgTable(
  'time_entries',
  {
    ...entryColumns(),
    userId: uuid('user_id').notNull().references(() => users.id),
    type: text('type', { enum: TIME_TYPES }).notNull().default('work'),
    workedOn: date('worked_on', { mode: 'string' }).notNull(),
    /** Both only when a timer was used. */
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** Null while the timer runs. */
    minutes: integer('minutes'),
    /** For one hour, as it was then. */
    rateCents: integer('rate_cents'),
    note: text('note').notNull().default(''),
  },
  (t) => [index().on(t.workorderId), uniqueIndex('time_entries_one_timer').on(t.workorderId, t.userId).where(sql`minutes is null and deleted_at is null`)],
);

/** Parts taken from the stock for a work order. Deleting one puts them back. */
export const partUses = pgTable(
  'part_uses',
  {
    ...entryColumns(),
    partId: uuid('part_id').notNull().references(() => parts.id),
    locationId: uuid('location_id').notNull().references(() => locations.id),
    quantity: quantity('quantity').notNull(),
    /** As it was then. */
    unitCostCents: integer('unit_cost_cents'),
  },
  (t) => [index().on(t.workorderId), index().on(t.partId)],
);

export const otherCosts = pgTable(
  'other_costs',
  {
    ...entryColumns(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
  },
  (t) => [index().on(t.workorderId)],
);
