import { z } from 'zod';
import type { OrderStatus } from '../purchasing';
import { cents, idList, longText, version, type FileRef, type RecordRef } from './common';
import { someQuantity } from './part';
import type { PersonRef } from './people';
import { calendarDate } from './workorder';

const place = z.string().trim().max(500, 'Use 500 characters or fewer.');
const line = z
  .object({
    /** Of a line that was there before. */
    id: z.uuid().optional(),
    /** Null for something that is not kept in stock. */
    partId: z.uuid('Choose a part.').nullable().default(null),
    description: z.string().trim().max(250, 'Use 250 characters or fewer.').default(''),
    quantity: someQuantity,
    /** Left out, it stays as it was, or becomes what the part costs. */
    unitCostCents: cents.nullable().optional(),
  })
  // Also said when another field is wrong, so that everything is mended at once.
  .refine((l) => l.partId || l.description, { path: ['description'], message: 'Enter what to order.', when: () => true });

const fields = {
  title: z.string().trim().min(1, 'Enter a title.').max(250),
  vendorId: z.uuid().nullable(),
  lines: z.array(line).min(1, 'Add at least one item.').max(200, 'Add up to 200 items.'),
  taxCents: cents,
  extras: z.array(z.object({ description: z.string().trim().min(1, 'Enter what it is for.').max(250), amountCents: cents })).max(20, 'Add up to 20 costs.'),
  dueDate: calendarDate.nullable(),
  notes: longText,
  shipTo: place,
  billTo: place,
  files: idList,
};
export const createPurchaseOrder = z.object(fields).partial().required({ title: true, lines: true });
export const updatePurchaseOrder = z.object(fields).partial().extend({ version });
/** The version says what the approver was looking at. */
export const approvePurchaseOrder = z.object({ version });
export const rejectPurchaseOrder = z.object({ version, reason: z.string().trim().min(1, 'Enter a reason.').max(1000, 'Use 1,000 characters or fewer.') });

export const receiveItems = z.object({
  lines: z
    .array(z.object({
      id: z.uuid(),
      quantity: someQuantity,
      /** Needed for parts, which go into the stock there. */
      locationId: z.uuid('Choose a location.').nullable().default(null),
      /** When it was not the price on the order. */
      unitCostCents: cents.optional(),
    }))
    .min(1, 'Enter what came in.')
    .max(400),
  /** Made once per form, so that sending it again counts nothing twice. */
  key: z.uuid(),
});

// Every amount below is null for those who may not see costs.
export interface OrderLine {
  id: string;
  part: RecordRef | null;
  description: string;
  quantity: number;
  received: number;
  unitCostCents: number | null;
  costCents: number | null;
}
export interface Receipt {
  id: string;
  by: PersonRef | null;
  at: string | Date;
  lines: { name: string; quantity: number; location: RecordRef | null; unitCostCents: number | null }[];
}
export interface PurchaseOrder {
  id: string;
  number: number;
  title: string;
  status: OrderStatus;
  vendor: RecordRef | null;
  lines: OrderLine[];
  taxCents: number | null;
  extras: { description: string; amountCents: number | null }[];
  totalCents: number | null;
  /** Whether every line has a price. */
  priced: boolean;
  dueDate: string | null;
  notes: string;
  shipTo: string;
  billTo: string;
  files: FileRef[];
  /** Who was asked by name. Empty means Administrators. */
  approvers: PersonRef[];
  /** Null when nobody did, or when a rule approved it. */
  decidedBy: PersonRef | null;
  decidedAt: string | Date | null;
  rejectReason: string | null;
  receipts: Receipt[];
  /** Where the person asking may take it next. */
  moves: OrderStatus[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
