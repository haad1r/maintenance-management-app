import { bigserial, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { organizations } from './org';

export type SubjectType =
  | 'workorder' | 'request' | 'asset' | 'part' | 'meter' | 'location' | 'category' | 'vendor' | 'team' | 'membership' | 'invite' | 'role' | 'organization' | 'portal' | 'procedure' | 'template' | 'purchaseorder' | 'automation' | 'plan' | 'customer' | 'quote' | 'rotation' | 'apikey' | 'webhook';
/** What live updates can be about: also things without a history. */
export type LiveSubject = SubjectType | 'conversation' | 'notification';

export type Changes = Record<string, { from: unknown; to: unknown }>;

export const activity = pgTable(
  'activity',
  {
    /** Order of events; two entries can share a timestamp. */
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    subjectType: text('subject_type').$type<SubjectType>().notNull(),
    subjectId: uuid('subject_id').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    /** The name given by someone without an account, who followed a shared link. */
    guestName: text('guest_name'),
    verb: text('verb').notNull(),
    changes: jsonb('changes').$type<Changes>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.organizationId, t.subjectType, t.subjectId, t.seq)],
);
