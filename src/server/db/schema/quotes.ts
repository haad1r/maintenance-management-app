import { date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { QUOTE_STATUSES, type LineKind } from '../../../shared/quotes';
import { users } from './auth';
import { recordColumns } from './base';
import { customers } from './customers';
import { organizations } from './org';
import { requests } from './requests';
import { workorders } from './workorders';

export interface SavedLine {
  kind: LineKind;
  partId: string | null;
  description: string;
  quantity: number;
  unitCents: number;
}

export const quotes = pgTable(
  'quotes',
  {
    ...recordColumns(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    customerId: uuid('customer_id').notNull().references(() => customers.id),
    requestId: uuid('request_id').references(() => requests.id),
    status: text('status', { enum: QUOTE_STATUSES }).notNull().default('draft'),
    /** Kept whole: what a customer agreed to does not change with a part's name. */
    lines: jsonb('lines').$type<SavedLine[]>().notNull(),
    taxPercent: numeric('tax_percent', { precision: 6, scale: 3, mode: 'number' }).notNull().default(0),
    terms: text('terms').notNull().default(''),
    notes: text('notes').notNull().default(''),
    validUntil: date('valid_until', { mode: 'string' }),
    customerOrderNumber: text('customer_order_number').notNull().default(''),
    /** Of the customer's link. Taking the quote back removes it. */
    token: text('token').unique(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    sentBy: uuid('sent_by').references(() => users.id),
    signedName: text('signed_name'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Null when the customer answered through the link. */
    decidedBy: uuid('decided_by').references(() => users.id),
    denyReason: text('deny_reason').notNull().default(''),
    workorderId: uuid('workorder_id').references(() => workorders.id),
  },
  (t) => [uniqueIndex('quotes_number').on(t.organizationId, t.number), index().on(t.organizationId, t.status), index().on(t.customerId), index().on(t.workorderId), index().on(t.requestId)],
);

/** The last quote number given out in each organization. */
export const quoteCounters = pgTable('quote_counters', {
  organizationId: uuid('organization_id').primaryKey().references(() => organizations.id),
  last: integer('last').notNull(),
});
