import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { recordColumns } from './base';
import { files } from './files';

export const categories = pgTable(
  'categories',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    icon: text('icon').notNull().default('tag'),
    colour: text('colour').notNull().default('blue'),
    pictureId: uuid('picture_id').references(() => files.id),
  },
  (t) => [index().on(t.organizationId)],
);
