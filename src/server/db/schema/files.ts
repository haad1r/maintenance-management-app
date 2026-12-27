import { boolean, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { SubjectType } from './activity';
import { users } from './auth';
import { organizations } from './org';
import { portals } from './portals';
import { shares } from './shares';

export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    name: text('name').notNull(),
    type: text('type').notNull(),
    size: integer('size').notNull(),
    hasThumbnail: boolean('has_thumbnail').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    /** Sent by someone without signing in, through this portal. */
    portalId: uuid('portal_id').references(() => portals.id),
    /** The same, through the link to a work order. */
    shareId: uuid('share_id').references(() => shares.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.organizationId), index().on(t.portalId), index().on(t.shareId)],
);

export const fileLinks = pgTable(
  'file_links',
  {
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    subjectType: text('subject_type').$type<SubjectType | 'comment' | 'procedure_version' | 'answer' | 'message'>().notNull(),
    subjectId: uuid('subject_id').notNull(),
    fileId: uuid('file_id').notNull().references(() => files.id),
    kind: text('kind', { enum: ['picture', 'file'] }).notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.subjectId, t.kind, t.fileId] }), index().on(t.fileId)],
);
