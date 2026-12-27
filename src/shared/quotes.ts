import { costOf } from './money';

export const QUOTE_STATUSES = ['draft', 'sent', 'approved', 'denied'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const LINE_KINDS = ['labour', 'part', 'other'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/** Each line is rounded to a whole cent, and the tax once, on their sum. */
export function quoteTotals({ lines, taxPercent }: { lines: { quantity: number; unitCents: number }[]; taxPercent: number }) {
  const subtotalCents = lines.reduce((sum, l) => sum + costOf(l.quantity, l.unitCents), 0);
  // In thousandths of a percent, so that no fraction is lost on the way.
  const taxCents = Math.round((subtotalCents * Math.round(taxPercent * 1000)) / 100_000);
  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}
