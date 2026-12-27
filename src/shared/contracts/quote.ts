import { z } from 'zod';
import { LINE_KINDS, quoteTotals, type LineKind, type QuoteStatus } from '../quotes';
import { cents, longText, version, type FileRef, type RecordRef } from './common';
import { someQuantity } from './part';
import type { PersonRef } from './people';
import { calendarDate } from './workorder';

const line = z
  .object({
    kind: z.enum(LINE_KINDS),
    partId: z.uuid().nullable().default(null),
    /** What the customer reads. Left empty for a part, it is the part's name. */
    description: z.string().trim().max(250, 'Use 250 characters or fewer.').default(''),
    quantity: someQuantity,
    unitCents: cents,
  })
  .refine((l) => l.description || (l.kind === 'part' && l.partId), { path: ['description'], message: 'Enter what it is for.', when: () => true })
  .transform((l) => (l.kind === 'part' ? l : { ...l, partId: null }));

const fields = {
  title: z.string().trim().min(1, 'Enter a title.').max(250),
  customerId: z.uuid('Choose a customer.'),
  /** The request it answers. */
  requestId: z.uuid().nullable(),
  lines: z.array(line).min(1, 'Add at least one item.').max(200, 'Add up to 200 items.').refine((l) => quoteTotals({ lines: l, taxPercent: 100 }).totalCents <= 2_000_000_000, 'This comes to more than a quote can hold.'),
  taxPercent: z.number('Enter a percentage.').min(0, 'Enter 0 or more.').max(100, 'Enter 100 or less.').refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'Use three decimals or fewer.'),
  terms: longText,
  /** Not shown to the customer. */
  notes: longText,
  validUntil: calendarDate.nullable(),
  customerOrderNumber: z.string().trim().max(100),
};
export const createQuote = z.object(fields).partial().required({ title: true, customerId: true, lines: true });
export const updateQuote = z.object(fields).partial().extend({ version });

/** To these of the customer's contacts. Without any, the link is only made. */
export const sendQuote = z.object({ version, emails: z.array(z.email()).max(50).default([]).transform((l) => [...new Set(l)]) });
export const reviseQuote = z.object({ version });
const reason = z.string().trim().max(1000, 'Use 1,000 characters or fewer.').default('');
/** What the customer said by phone or on paper. */
export const decideQuote = z.object({ version, status: z.enum(['approved', 'denied']), reason });

const signerName = z.string().trim().min(1, 'Enter your name.').max(100);
/** What the customer sends from the link. The version says which prices they were looking at. */
export const answerQuote = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('approved'),
    version,
    name: signerName,
    signature: z.string('Sign here.').regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/, 'Sign here.').max(500_000),
    /** Left as it was when this is missing. */
    customerOrderNumber: z.string().trim().max(100).optional(),
  }),
  z.object({ status: z.literal('denied'), version, name: signerName, reason }),
]);

export interface QuoteLine {
  kind: LineKind;
  part: RecordRef | null;
  description: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}
interface Amounts {
  taxPercent: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}
export interface Quote extends Amounts {
  id: string;
  number: number;
  title: string;
  customer: RecordRef;
  request: { id: string; number: number; title: string } | null;
  status: QuoteStatus;
  lines: QuoteLine[];
  terms: string;
  notes: string;
  validUntil: string | null;
  expired: boolean;
  customerOrderNumber: string;
  /** The secret part of the customer's link, once sent. */
  token: string | null;
  sentAt: string | Date | null;
  /** Whom the customer said they are. */
  signedName: string | null;
  signature: FileRef | null;
  decidedAt: string | Date | null;
  /** Null when the customer decided it themselves. */
  decidedBy: PersonRef | null;
  denyReason: string;
  workOrder: { id: string; number: number } | null;
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
export const quotePath = (token: string) => `/quote/${token}`;

/** All that someone with the link learns. */
export interface PublicQuote extends Amounts {
  organization: { name: string; colour: string | null; address: string; hasLogo: boolean; timeZone: string; dateFormat: string; currency: string };
  number: number;
  title: string;
  customer: string;
  status: 'sent' | 'approved' | 'denied';
  lines: Omit<QuoteLine, 'part'>[];
  terms: string;
  validUntil: string | null;
  expired: boolean;
  customerOrderNumber: string;
  sentAt: string | Date | null;
  signedName: string | null;
  decidedAt: string | Date | null;
  version: number;
}
