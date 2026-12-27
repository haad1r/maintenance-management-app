/** Reads an amount such as "1,299.99" as whole cents. Nothing is null. What is not an amount is NaN, and a third decimal gives a fraction, so both can be refused. */
export function amountToCents(text: string): number | null {
  const written = text.replace(/[\s$]/g, '');
  if (!written) return null;
  // Elsewhere "12,50" is twelve and a half, so a comma only counts where thousands are parted.
  if (written.includes(',') && !/^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(written)) return NaN;
  const plain = written.replaceAll(',', '');
  const cents = Math.round(Number(plain) * 100);
  return /\.\d\d\d*[1-9]/.test(plain) ? cents + 0.5 : cents;
}

/** For showing an amount in a field again. */
export const centsToAmount = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2));

// Each line is rounded to a whole cent, half up, so that a total is always the sum of the lines shown.
export const labourOf = (minutes: number, rateCents: number | null): number => Math.round((minutes * (rateCents ?? 0)) / 60);
export const costOf = (quantity: number, unitCostCents: number | null): number => Math.round((Math.round(quantity * 1000) * (unitCostCents ?? 0)) / 1000);
