import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { PRIORITIES, WORK_TYPES } from '../../../shared/contracts/workorder';
import type { TemplateField } from '../../../shared/template';
import { assets } from './assets';
import { recordColumns } from './base';
import { locations } from './locations';
import { procedures } from './procedures';

/** Work orders to start from. People, teams, categories and vendors are links, as on work orders. */
export const templates = pgTable(
  'templates',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    estimatedMinutes: integer('estimated_minutes'),
    workType: text('work_type', { enum: WORK_TYPES }).notNull().default('reactive'),
    priority: text('priority', { enum: PRIORITIES }).notNull().default('none'),
    procedureId: uuid('procedure_id').references(() => procedures.id),
    locationId: uuid('location_id').references(() => locations.id),
    assetId: uuid('asset_id').references(() => assets.id),
    hidden: jsonb('hidden').$type<TemplateField[]>().notNull().default([]),
    required: jsonb('required').$type<TemplateField[]>().notNull().default([]),
  },
  (t) => [index().on(t.organizationId)],
);
