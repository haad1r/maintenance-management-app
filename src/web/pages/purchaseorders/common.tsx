import { Ban, CircleCheckBig, ClipboardCheck, ClipboardX, Hourglass, type LucideIcon, PackageCheck, PackageOpen, ReceiptText } from 'lucide-react';
import type { OrderLine, PurchaseOrder } from '@shared/contracts/purchaseorder';
import type { OrderStatus } from '@shared/purchasing';
import { useCan, useMe } from '../../api';
import type { Kind } from '../../ui/detail/record';
import { Badge } from '../../ui/display';

export const orderKind: Kind = { entity: 'purchaseorder', name: 'Purchase Order', path: '/purchaseorders', resource: 'purchaseorders' };
export const OrderIcon = ReceiptText;

export const ORDER_STATUS: Record<OrderStatus, { label: string; icon: LucideIcon; text: string }> = {
  requested: { label: 'Requested', icon: Hourglass, text: 'text-c-orange' },
  pending: { label: 'Pending', icon: Hourglass, text: 'text-c-orange' },
  approved: { label: 'Approved', icon: ClipboardCheck, text: 'text-primary' },
  rejected: { label: 'Rejected', icon: ClipboardX, text: 'text-danger' },
  partially_fulfilled: { label: 'Partially Fulfilled', icon: PackageOpen, text: 'text-c-purple' },
  fulfilled: { label: 'Fulfilled', icon: PackageCheck, text: 'text-c-green' },
  complete: { label: 'Complete', icon: CircleCheckBig, text: 'text-c-green' },
  cancelled: { label: 'Cancelled', icon: Ban, text: 'text-muted' },
};
export function OrderBadge({ status }: { status: OrderStatus }) {
  const { label, icon: Icon, text } = ORDER_STATUS[status];
  return <Badge icon={<Icon size={14} className={text} aria-hidden />}>{label}</Badge>;
}

export const isWaiting = ({ status }: Pick<PurchaseOrder, 'status'>) => status === 'requested' || status === 'pending';
export const itemName = ({ part, description }: Pick<OrderLine, 'part' | 'description'>) => part?.name ?? description;

/** Orders can be switched off for the whole organization. */
export const useOrders = () => !!useMe().organization.purchaseOrdersEnabled;
export function useMayOrder() {
  const on = useOrders();
  return useCan('purchaseorder.create') && on;
}
