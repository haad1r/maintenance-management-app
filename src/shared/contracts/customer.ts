import { z } from 'zod';
import { idList, longText, recordName, version, type FileRef, type RecordRef } from './common';
import type { PersonRef } from './people';
import { vendorContact, type VendorContact } from './vendor';

export const NEEDS_LOCATION = 'Customers must have at least one location.';
const fields = {
  name: recordName,
  notes: longText,
  contacts: z.array(vendorContact).max(50),
  locationIds: idList,
  /** The thumbnail. */
  pictures: idList.refine((list) => list.length <= 1, 'Choose one picture.'),
  files: idList,
};
export const createCustomer = z
  .object(fields)
  .partial()
  .required({ name: true })
  .extend({
    /** Also makes a location with the customer's name. */
    newLocation: z.boolean().default(false),
    /** Also makes a request portal for them. */
    portal: z.boolean().default(false),
  })
  .refine((c) => c.newLocation || c.locationIds?.length, { path: ['locationIds'], message: NEEDS_LOCATION });
export const updateCustomer = z.object({ ...fields, locationIds: idList.refine((list) => list.length > 0, NEEDS_LOCATION) }).partial().extend({ version });

export interface Customer {
  id: string;
  name: string;
  notes: string;
  contacts: VendorContact[];
  locations: RecordRef[];
  assets: RecordRef[];
  /** Only for those who manage portals. */
  portals: { id: string; name: string; token: string; enabled: boolean }[];
  pictures: FileRef[];
  files: FileRef[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
