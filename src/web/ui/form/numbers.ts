/** From what was typed to a number. What is not one is NaN, which every schema refuses. */
export const numberIn = (text: string): number => (text.trim() ? Number(text) : Number.NaN);
export const numberOrNull = (text: string): number | null => (text.trim() ? Number(text) : null);

/** The same for large numbers, which people write with commas. "1,5" is refused: a comma might be meant as the decimal point. */
export const bigNumberIn = (text: string): number => {
  const plain = text.replace(/\s/g, '').replace(/^−/, '-');
  return /^-?(\d{1,3}(,\d{3})+|\d*)(\.\d*)?$/.test(plain) && /\d/.test(plain) ? Number(plain.replaceAll(',', '')) : Number.NaN;
};

/** With a real minus sign. */
export const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : String(n));
export const units = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`;
