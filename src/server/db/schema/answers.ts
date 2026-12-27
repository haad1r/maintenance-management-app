import { index, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { Answer } from '../../../shared/procedure';
import { users } from './auth';
import { organizations } from './org';
import { procedureVersions } from './procedures';
import { workorders } from './workorders';

/** What was filled in on a work order, one row for each field. Files are linked to the row. */
export const procedureAnswers = pgTable(
  'procedure_answers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    workorderId: uuid('workorder_id').notNull().references(() => workorders.id),
    /** Changing the procedure and changing it back finds the old answers again. */
    versionId: uuid('version_id').notNull().references(() => procedureVersions.id),
    fieldId: text('field_id').notNull(),
    value: jsonb('value').$type<Exclude<Answer, null>>().notNull(),
    answeredBy: uuid('answered_by').references(() => users.id),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull(),
  },
  (t) => [unique().on(t.workorderId, t.versionId, t.fieldId), index().on(t.organizationId)],
);
