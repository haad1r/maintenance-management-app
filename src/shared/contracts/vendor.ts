import { z } from 'zod';
import { idList, longText, recordName, typeList, version, type FileRef, type RecordRef } from './common';
import { colour, type PersonRef } from './people';

const text = z.string().trim().max(200).default('');
export const vendorContact = z
  .object({ name: text, role: text, email: text.pipe(z.union([z.literal(''), z.email('Enter a valid email address.')])), phone: text })
  .refine((c) => c.name || c.email || c.phone, 'Enter a name, email or phone number.');
export type VendorContact = z.output<typeof vendorContact>;

const fields = {
  name: recordName,
  colour,
  description: longText,
  types: typeList,
  contacts: z.array(vendorContact).max(50),
  locationIds: idList,
  assetIds: idList,
  partIds: idList,
  pictures: idList,
  files: idList,
};
export const createVendor = z.object(fields).partial().required({ name: true });
export const updateVendor = z.object(fields).partial().extend({ version });

export interface Vendor {
  id: string;
  name: string;
  colour: string;
  description: string;
  types: string[];
  contacts: VendorContact[];
  locations: RecordRef[];
  assets: RecordRef[];
  parts: RecordRef[];
  pictures: FileRef[];
  files: FileRef[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
