import { sql } from 'drizzle-orm';
import { bigserial, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { MOVE_REASONS } from '../../../shared/contracts/part';
import { users } from './auth';
import { quantity, recordColumns } from './base';
import { locations } from './locations';
import { organizations } from './org';
import { purchaseOrders } from './purchaseorders';
import { workorders } from './workorders';

export const parts = pgTable(
  'parts',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    code: text('code'),
    types: text('types').array().notNull(),
    unitCostCents: integer('unit_cost_cents'),
    leadTimeDays: integer('lead_time_days'),
    /** The id this had in the system it was imported from. */
    externalId: text('external_id'),
  },
  (t) => [index().on(t.organizationId), uniqueIndex('parts_external_id').on(t.organizationId, t.externalId).where(sql`external_id is not null and deleted_at is null`)],
);

/** Where a part is kept. Only `moveStock` changes the quantity. */
export const partStock = pgTable(
  'part_stock',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    partId: uuid('part_id').notNull().references(() => parts.id),
    locationId: uuid('location_id').notNull().references(() => locations.id),
    area: text('area').notNull().default(''),
    quantity: quantity('quantity').notNull().default(0),
    minimum: quantity('minimum'),
    maximum: quantity('maximum'),
    position: integer('position').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.partId, t.locationId] }), index().on(t.locationId)],
);

/** Every change of a quantity, never edited or deleted. */
export const stockMoves = pgTable(
  'stock_moves',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    partId: uuid('part_id').notNull().references(() => parts.id),
    locationId: uuid('location_id').notNull().references(() => locations.id),
    change: quantity('change').notNull(),
    after: quantity('after').notNull(),
    reason: text('reason', { enum: MOVE_REASONS }).notNull(),
    note: text('note').notNull().default(''),
    /** What it was used for. */
    workorderId: uuid('workorder_id').references(() => workorders.id),
    /** The order it came with. */
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
    by: uuid('by').references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.partId, t.id)],
);
