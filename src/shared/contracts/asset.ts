import { z } from 'zod';
import { code, idList, longText, recordName, typeList, version, type FileRef, type RecordRef } from './common';
import type { PersonRef, TeamRef } from './people';

export const CRITICALITIES = ['critical', 'important', 'normal'] as const;
export const ASSET_STATUSES = ['online', 'offline', 'do_not_track'] as const;
export const DOWNTIME_TYPES = ['planned', 'unplanned'] as const;

const short = z.string().trim().max(200);
const fields = {
  name: recordName,
  types: typeList,
  pictures: idList,
  files: idList,
  locationId: z.uuid().nullable(),
  criticality: z.enum(CRITICALITIES).nullable(),
  description: longText,
  year: z.number('Enter a four-digit year.').int('Enter a four-digit year.').min(1800, 'Enter a four-digit year.').max(2200, 'Enter a four-digit year.').nullable(),
  manufacturer: short,
  model: short,
  serialNumber: short,
  teamIds: idList,
  code,
  vendorIds: idList,
  customerId: z.uuid().nullable(),
  partIds: idList,
  parentId: z.uuid().nullable(),
};
export const createAsset = z.object(fields).partial().required({ name: true });
export const updateAsset = z.object(fields).partial().extend({ version });

export const setAssetStatus = z
  .object({
    status: z.enum(ASSET_STATUSES),
    downtimeType: z.enum(DOWNTIME_TYPES).nullable().default(null),
    reason: short.nullable().default(null).transform((r) => r || null),
    note: z.string().trim().max(2000).default(''),
  })
  .refine((s) => s.status !== 'offline' || s.downtimeType, { path: ['downtimeType'], message: 'Choose planned or unplanned.' })
  .transform((s) => (s.status === 'offline' ? s : { ...s, downtimeType: null, reason: null }));

export interface AssetStatus {
  status: (typeof ASSET_STATUSES)[number];
  downtimeType: (typeof DOWNTIME_TYPES)[number] | null;
  reason: string | null;
}
export interface AssetStatusEvent extends AssetStatus {
  id: string;
  note: string;
  at: string | Date;
  by: PersonRef | null;
}
export interface Asset {
  id: string;
  name: string;
  types: string[];
  status: AssetStatus;
  criticality: (typeof CRITICALITIES)[number] | null;
  description: string;
  year: number | null;
  manufacturer: string;
  model: string;
  serialNumber: string;
  code: string | null;
  location: RecordRef | null;
  parent: RecordRef | null;
  path: RecordRef[];
  childCount: number;
  teams: TeamRef[];
  vendors: RecordRef[];
  customer: RecordRef | null;
  parts: RecordRef[];
  pictures: FileRef[];
  files: FileRef[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
