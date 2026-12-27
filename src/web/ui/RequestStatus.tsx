import { FileCheck2, FileClock, FileX2, type LucideIcon } from 'lucide-react';
import type { RequestStatus } from '@shared/contracts/request';
import { Badge } from './display';

export const REQUEST_STATUS: Record<RequestStatus, { label: string; icon: LucideIcon; text: string }> = {
  pending: { label: 'Pending', icon: FileClock, text: 'text-c-orange' },
  approved: { label: 'Approved', icon: FileCheck2, text: 'text-primary' },
  declined: { label: 'Declined', icon: FileX2, text: 'text-danger' },
};
export function RequestBadge({ status }: { status: RequestStatus }) {
  const { label, icon: Icon, text } = REQUEST_STATUS[status];
  return <Badge icon={<Icon size={14} className={text} aria-hidden />}>{label}</Badge>;
}
