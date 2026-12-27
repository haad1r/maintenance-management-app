import { z } from 'zod';
import { cents, code, idList, longText, recordName, typeList, version, type FileRef, type RecordRef } from './common';
import type { PersonRef, TeamRef } from './people';

export const MOVE_REASONS = ['initial', 'used', 'returned', 'received', 'adjusted', 'transferred'] as const;
export type MoveReason = (typeof MOVE_REASONS)[number];

const isFine = (n: number) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-4;
const quantity = z.number('Enter a number.').min(0, 'Enter 0 or more.').max(1_000_000_000, 'This number is too large.').refine(isFine, 'Use three decimals or fewer.');
export const someQuantity = quantity.refine((n) => n > 0, 'Enter more than 0.');
const note = z.string().trim().max(500, 'Use 500 characters or fewer.').default('');

const stockRow = z
  .object({
    locationId: z.uuid('Choose a location.'),
    area: z.string().trim().max(100, 'Use 100 characters or fewer.').default(''),
    /** Only for a place that is new to this part. Afterwards it changes through a count, new stock or a transfer. */
    quantity: quantity.optional(),
    minimum: quantity.nullable().default(null),
    maximum: quantity.nullable().default(null),
  })
  .refine((s) => s.minimum === null || s.maximum === null || s.maximum >= s.minimum, { path: ['maximum'], message: 'Enter at least the minimum.' });
const stock = z.array(stockRow).max(200).superRefine((rows, issues) => {
  rows.forEach((r, n) => {
    if (rows.findIndex((x) => x.locationId === r.locationId) !== n) issues.addIssue({ code: 'custom', path: [n, 'locationId'], message: 'This location is already in the list.' });
  });
});

const fields = {
  name: recordName,
  pictures: idList,
  description: longText,
  code,
  types: typeList,
  stock,
  unitCostCents: cents.nullable(),
  leadTimeDays: z.number('Enter a number of days.').int('Enter whole days.').min(0, 'Enter 0 or more.').max(3650, 'Enter 3,650 days or fewer.').nullable(),
  assetIds: idList,
  teamIds: idList,
  vendorIds: idList,
  files: idList,
};
export const createPart = z.object(fields).partial().required({ name: true });
export const updatePart = z.object(fields).partial().extend({ version });

/** How many were counted. */
export const adjustStock = z.object({ locationId: z.uuid('Choose a location.'), quantity, note });
export const restock = z.object({ locationId: z.uuid('Choose a location.'), quantity: someQuantity, note });
export const transferStock = z
  .object({ fromId: z.uuid('Choose a location.'), toId: z.uuid('Choose a location.'), quantity: someQuantity, note })
  .refine((m) => m.fromId !== m.toId, { path: ['toId'], message: 'Choose another location.' });

/** Parts that work is expected to need, each once. */
export const plannedPartList = z
  .array(z.object({ partId: z.uuid('Choose a part.'), locationId: z.uuid('Choose a location.').nullable().default(null), quantity: someQuantity }))
  .max(100, 'Add up to 100 parts.')
  .superRefine((rows, issues) => {
    rows.forEach((r, n) => {
      if (rows.findIndex((x) => x.partId === r.partId) !== n) issues.addIssue({ code: 'custom', path: [n, 'partId'], message: 'This part is already in the list.' });
    });
  });
export interface PlannedPart {
  part: RecordRef;
  /** Null means wherever there are some. */
  location: RecordRef | null;
  quantity: number;
}

export interface PartStock {
  location: RecordRef;
  area: string;
  quantity: number;
  minimum: number | null;
  maximum: number | null;
  needsRestock: boolean;
}
export interface Part {
  id: string;
  name: string;
  description: string;
  code: string | null;
  types: string[];
  /** Everywhere together. */
  quantity: number;
  needsRestock: boolean;
  stock: PartStock[];
  /** Null also for those who may not see costs. */
  unitCostCents: number | null;
  leadTimeDays: number | null;
  assets: RecordRef[];
  teams: TeamRef[];
  vendors: RecordRef[];
  pictures: FileRef[];
  files: FileRef[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
export interface StockMove {
  id: string;
  location: RecordRef;
  change: number;
  /** How many there were afterwards. */
  after: number;
  reason: MoveReason;
  note: string;
  /** What it was used for, when this person may see that work order. */
  workOrder: { id: string; number: number } | null;
  /** What it came with, in the same way. */
  purchaseOrder: { id: string; number: number } | null;
  by: PersonRef | null;
  at: string | Date;
}
