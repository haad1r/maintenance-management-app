import { index, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './org';

export type LinkSource = 'workorder' | 'asset' | 'part' | 'location' | 'procedure' | 'template' | 'plan';
export type LinkTarget = 'team' | 'vendor' | 'category' | 'person' | 'location' | 'asset' | 'relevant_team';

/** Many-to-many links between records, such as an asset's vendors. The service checks both ends. */
export const recordLinks = pgTable(
  'record_links',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    fromType: text('from_type').$type<LinkSource>().notNull(),
    fromId: uuid('from_id').notNull(),
    toType: text('to_type').$type<LinkTarget>().notNull(),
    toId: uuid('to_id').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.fromId, t.toType, t.toId] }), index().on(t.toId, t.fromType)],
);

/** Codes are shared by locations, assets and parts, so a scan always finds exactly one record. */
export const codes = pgTable(
  'codes',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    code: text('code').notNull(),
    subjectType: text('subject_type', { enum: ['location', 'asset', 'part'] }).notNull(),
    subjectId: uuid('subject_id').notNull().unique(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.code] })],
);
