import { z } from 'zod';
import { recordName, version } from './common';
import { colour, type PersonRef } from './people';

/** Icon names from the Lucide set. */
export const CATEGORY_ICONS = [
  'tag', 'wrench', 'hammer', 'zap', 'droplet', 'flame', 'fan', 'snowflake', 'lightbulb', 'shield', 'shield-check', 'triangle-alert',
  'clipboard-check', 'clipboard-list', 'calendar-check', 'paintbrush', 'brush-cleaning', 'trash-2', 'trees', 'leaf', 'truck', 'car',
  'building-2', 'house', 'door-open', 'key-round', 'lock', 'camera', 'monitor', 'wifi', 'phone', 'volume-2', 'utensils', 'bath',
  'book-open', 'users', 'package', 'shopping-cart', 'settings', 'search-check',
] as const;

const fields = {
  name: recordName,
  icon: z.enum(CATEGORY_ICONS),
  colour,
  pictureId: z.uuid().nullable(),
};
export const createCategory = z.object(fields).partial().required({ name: true });
export const updateCategory = z.object(fields).partial().extend({ version });

export interface Category {
  id: string;
  name: string;
  icon: (typeof CATEGORY_ICONS)[number];
  colour: string;
  pictureId: string | null;
  pictureUrl: string | null;
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
