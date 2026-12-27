import { bigserial, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { ORDER_STATUSES } from '../../../shared/purchasing';
import { users } from './auth';
import { quantity, recordColumns } from './base';
import { locations } from './locations';
import { organizations } from './org';
import { parts } from './parts';
import { vendors } from './vendors';

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    ...recordColumns(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    status: text('status', { enum: ORDER_STATUSES }).notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    taxCents: integer('tax_cents').notNull().default(0),
    extras: jsonb('extras').$type<{ description: string; amountCents: number }[]>().notNull().default([]),
    dueDate: date('due_date', { mode: 'string' }),
    notes: text('notes').notNull().default(''),
    shipTo: text('ship_to').notNull().default(''),
    billTo: text('bill_to').notNull().default(''),
    /** Those a rule sent it to, who may see and decide it whatever their role. Empty means Administrators. */
    approverIds: uuid('approver_ids').array().notNull().default([]),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    rejectReason: text('reject_reason'),
  },
  (t) => [uniqueIndex('purchase_orders_number').on(t.organizationId, t.number), index().on(t.organizationId, t.status), index().on(t.vendorId)],
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    orderId: uuid('order_id').notNull().references(() => purchaseOrders.id),
    /** Null for something that is not kept in stock. */
    partId: uuid('part_id').references(() => parts.id),
    description: text('description').notNull().default(''),
    quantity: quantity('quantity').notNull(),
    received: quantity('received').notNull().default(0),
    unitCostCents: integer('unit_cost_cents'),
    position: integer('position').notNull(),
  },
  (t) => [index().on(t.orderId), index().on(t.partId)],
);

/** One delivery, never edited or deleted. The key makes sending it again harmless. */
export const purchaseReceipts = pgTable(
  'purchase_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    orderId: uuid('order_id').notNull().references(() => purchaseOrders.id),
    key: uuid('key').notNull(),
    by: uuid('by').references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('purchase_receipts_key').on(t.orderId, t.key)],
);

export const purchaseReceiptLines = pgTable(
  'purchase_receipt_lines',
  {
    receiptId: uuid('receipt_id').notNull().references(() => purchaseReceipts.id),
    position: integer('position').notNull(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    lineId: uuid('line_id').notNull().references(() => purchaseOrderLines.id),
    quantity: quantity('quantity').notNull(),
    locationId: uuid('location_id').references(() => locations.id),
    /** What was paid for one. */
    unitCostCents: integer('unit_cost_cents'),
  },
  (t) => [primaryKey({ columns: [t.receiptId, t.position] })],
);

/** The last purchase order number given out in each organization. */
export const purchaseOrderCounters = pgTable('purchase_order_counters', {
  organizationId: uuid('organization_id').primaryKey().references(() => organizations.id),
  last: integer('last').notNull(),
});
