import { z } from 'zod';
import { filterSchema, type Filter } from '../filters';

export const FILTER_PAGES = ['workorders', 'reports', 'assethealth', 'requests', 'assets', 'parts', 'meters', 'automations', 'plans', 'purchaseorders', 'locations', 'categories', 'vendors', 'customers', 'quotes', 'people', 'teams'] as const;
export const filterPage = z.enum(FILTER_PAGES);

export const createSavedFilter = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(80),
  page: filterPage,
  filters: z.array(filterSchema).max(30),
  sort: z.string().max(60).nullable(),
});
export const updateSavedFilter = createSavedFilter.omit({ page: true }).partial();

export interface SavedFilter {
  id: string;
  name: string;
  page: (typeof FILTER_PAGES)[number];
  filters: Filter[];
  sort: string | null;
}
