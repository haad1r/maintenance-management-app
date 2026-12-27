/** Quantities have up to three decimals, so they are added as whole thousandths. */
const SCALE = 1000;
const whole = (n: number) => Math.round(n * SCALE);

export const sumOf = (quantities: number[]): number => quantities.reduce((sum, n) => sum + whole(n), 0) / SCALE;
export const minus = (a: number, b: number): number => (whole(a) - whole(b)) / SCALE;
/** Fills each place that runs low up to its maximum, or its minimum when it has none. Never nothing. */
export const restockQuantity = (stock: { quantity: number; minimum: number | null; maximum: number | null }[]): number =>
  sumOf(stock.filter(needsRestock).map((s) => minus(s.maximum ?? s.minimum!, s.quantity))) || 1;
/** At the minimum counts too. Without a minimum nobody asked to be warned. */
export const needsRestock = ({ quantity, minimum }: { quantity: number; minimum: number | null }): boolean => minimum !== null && quantity <= minimum;
