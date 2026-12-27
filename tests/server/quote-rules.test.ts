import { expect, test } from 'vitest';
import { createQuote } from '../../src/shared/contracts/quote';
import { quoteTotals } from '../../src/shared/quotes';

const line = (quantity: number, unitCents: number) => ({ quantity, unitCents });

test('lines are rounded one by one, the tax once on their sum', () => {
  expect(quoteTotals({ lines: [line(2.5, 1299), line(3, 33)], taxPercent: 8.875 })).toEqual({ subtotalCents: 3347, taxCents: 297, totalCents: 3644 });
  // Taxing each of these on its own would give nothing.
  expect(quoteTotals({ lines: Array.from({ length: 100 }, () => line(1, 4)), taxPercent: 10 })).toEqual({ subtotalCents: 400, taxCents: 40, totalCents: 440 });
  expect(quoteTotals({ lines: [line(1, 999)], taxPercent: 0 }).taxCents).toBe(0);
  expect(quoteTotals({ lines: [line(1, 999)], taxPercent: 100 }).totalCents).toBe(1998);
  expect(quoteTotals({ lines: [line(1, 100)], taxPercent: 0.5 }).taxCents).toBe(1);
});

test('what a quote can hold', () => {
  const quote = (more: object) => createQuote.safeParse({ title: 'Roof', customerId: crypto.randomUUID(), lines: [{ kind: 'other', description: 'Work', ...line(1, 100) }], ...more });
  expect(quote({}).success).toBe(true);
  expect(quote({ taxPercent: 8.875 }).success).toBe(true);
  expect(quote({ taxPercent: 8.8755 }).success).toBe(false);
  expect(quote({ taxPercent: 101 }).success).toBe(false);
  expect(quote({ lines: [] }).success).toBe(false);
  expect(quote({ lines: [{ kind: 'labour', description: ' ', ...line(1, 1) }] }).success).toBe(false);
  expect(quote({ lines: Array.from({ length: 20 }, () => ({ kind: 'other', description: 'x', ...line(1, 100_000_000) })) }).success).toBe(false);
  expect(quote({ lines: [{ kind: 'other', partId: crypto.randomUUID(), description: 'x', ...line(1, 1) }] }).data!.lines[0]!.partId).toBeNull();
});
