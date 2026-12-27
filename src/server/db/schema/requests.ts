import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { REQUEST_STATUSES } from '../../../shared/contracts/request';
import { PRIORITIES } from '../../../shared/contracts/workorder';
import { assets } from './assets';
import { users } from './auth';
import { automations } from './automations';
import { recordColumns } from './base';
import { locations } from './locations';
import { organizations } from './org';
import { portals } from './portals';
import { workorders } from './workorders';

export const requests = pgTable(
  'requests',
  {
    ...recordColumns(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    priority: text('priority', { enum: PRIORITIES }).notNull().default('none'),
    locationId: uuid('location_id').references(() => locations.id),
    assetId: uuid('asset_id').references(() => assets.id),
    contact: text('contact').notNull().default(''),
    portalId: uuid('portal_id').references(() => portals.id),
    /** The automation that asked. */
    automationId: uuid('automation_id').references(() => automations.id),
    /** Whoever asked through a portal wants emails; `contact` is then their address. */
    wantsUpdates: boolean('wants_updates').notNull().default(false),
    status: text('status', { enum: REQUEST_STATUSES }).notNull().default('pending'),
    declineReason: text('decline_reason'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Made when the request was approved. */
    workorderId: uuid('workorder_id').unique().references(() => workorders.id),
  },
  (t) => [uniqueIndex('requests_number').on(t.organizationId, t.number), index().on(t.organizationId, t.status), index().on(t.createdBy)],
);

/** The last request number given out in each organization. */
export const requestCounters = pgTable('request_counters', {
  organizationId: uuid('organization_id').primaryKey().references(() => organizations.id),
  last: integer('last').notNull(),
});
