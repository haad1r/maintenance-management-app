import { costOf } from './money';

/** Asked for by someone who may not approve (requested), or by someone who may (pending). Both wait for an answer. */
export const ORDER_STATUSES = ['requested', 'pending', 'approved', 'rejected', 'partially_fulfilled', 'fulfilled', 'complete', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

interface Who {
  /** Whether anything has come in. */
  received: boolean;
  /** May decide about this order. */
  isApprover: boolean;
  /** May decide about every order, and close it. */
  isAdmin: boolean;
  /** May change it, and so receive or cancel it. */
  mayEdit: boolean;
}
export const ANYONE = { isApprover: true, isAdmin: true, mayEdit: true };

/** Where an order can go next, as far as this person may take it. The same rules hold on the server and in the buttons. */
export function allowedMoves(status: OrderStatus, { received, isApprover, isAdmin, mayEdit }: Who): OrderStatus[] {
  const cancel: OrderStatus[] = mayEdit && !received ? ['cancelled'] : [];
  switch (status) {
    case 'requested':
    case 'pending': return [...(isApprover || isAdmin ? (['approved', 'rejected'] as const) : []), ...cancel];
    case 'approved': return [...(mayEdit ? (['partially_fulfilled', 'fulfilled'] as const) : []), ...cancel];
    case 'rejected': return cancel;
    case 'partially_fulfilled': return [...(mayEdit ? (['partially_fulfilled', 'fulfilled'] as const) : []), ...(isAdmin ? (['complete'] as const) : [])];
    case 'fulfilled': return isAdmin ? ['complete'] : [];
    case 'complete':
    case 'cancelled': return [];
  }
}

export interface OrderAmounts {
  lines: { quantity: number; unitCostCents: number | null }[];
  taxCents: number;
  extras: { amountCents: number }[];
}
/** `priced` is whether every line has a price, so whether the total is all there is to pay. */
export const orderTotal = ({ lines, taxCents, extras }: OrderAmounts) => ({
  totalCents: lines.reduce((sum, l) => sum + costOf(l.quantity, l.unitCostCents), 0) + extras.reduce((sum, e) => sum + e.amountCents, 0) + taxCents,
  priced: lines.every((l) => l.unitCostCents !== null),
});

export interface ApprovalRule {
  minCents: number;
  /** Null means without limit. */
  maxCents: number | null;
  approve: 'automatic' | { userIds: string[] };
}
/** The first rule that fits. Null means it goes to Administrators, also when a price is missing. */
export const approvalFor = (rules: ApprovalRule[], { totalCents, priced }: ReturnType<typeof orderTotal>): ApprovalRule['approve'] | null =>
  (priced && rules.find((r) => totalCents >= r.minCents && (r.maxCents === null || totalCents <= r.maxCents))?.approve) || null;
