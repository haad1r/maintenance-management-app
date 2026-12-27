import { ArrowDown, ArrowUp, Check, CirclePause, CornerDownRight, Inbox, LockOpen, type LucideIcon, Minus, RefreshCcw, RefreshCw } from 'lucide-react';
import { Link, type To } from 'react-router';
import type { Category } from '@shared/contracts/category';
import type { Priority, WorkOrder, WorkOrderStatus, WorkType } from '@shared/contracts/workorder';
import { useFormat } from '../format';
import { categoryIcons } from './categoryIcons';
import { cx } from './cx';
import { Badge, IconTile } from './display';

import { STATUS_LABEL } from '@shared/notifications';
export const STATUS: Record<WorkOrderStatus, { label: string; icon: LucideIcon; text: string }> = {
  open: { label: STATUS_LABEL.open, icon: LockOpen, text: 'text-primary' },
  on_hold: { label: STATUS_LABEL.on_hold, icon: CirclePause, text: 'text-c-orange' },
  in_progress: { label: STATUS_LABEL.in_progress, icon: RefreshCw, text: 'text-c-blue' },
  done: { label: STATUS_LABEL.done, icon: Check, text: 'text-c-green' },
};
export const PRIORITY: Record<Priority, { label: string; icon: LucideIcon | null; fill: string }> = {
  none: { label: 'None', icon: null, fill: '' },
  low: { label: 'Low', icon: ArrowDown, fill: 'bg-c-green' },
  medium: { label: 'Medium', icon: Minus, fill: 'bg-warn' },
  high: { label: 'High', icon: ArrowUp, fill: 'bg-danger' },
};
export const WORK_TYPE: Record<WorkType, string> = { reactive: 'Reactive', preventive: 'Preventive', other: 'Other' };

export function StatusText({ status, size = 14 }: { status: WorkOrderStatus; size?: number }) {
  const { label, icon: Icon, text } = STATUS[status];
  return <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap', text)}><Icon size={size} aria-hidden />{label}</span>;
}

export function PriorityMark({ priority }: { priority: Priority }) {
  const { icon: Icon, fill } = PRIORITY[priority];
  return Icon && <span className={cx('inline-flex size-3.5 items-center justify-center rounded-full text-white', fill)}><Icon size={10} strokeWidth={3} aria-hidden /></span>;
}
export const PriorityBadge = ({ priority }: { priority: Priority }) =>
  priority === 'none' ? null : <Badge icon={<PriorityMark priority={priority} />}>{PRIORITY[priority].label}</Badge>;

/** Before a title: whether the work repeats, or is part of other work. */
export function TitleMarks({ wo }: { wo: Pick<WorkOrder, 'recurrence' | 'parent'> }) {
  return (
    <>
      {wo.recurrence && <span title="Repeats" className="shrink-0 text-muted"><RefreshCcw size={13} aria-hidden /><span className="sr-only">Repeats </span></span>}
      {wo.parent && <span title={`Part of #${wo.parent.number}`} className="shrink-0 text-muted"><CornerDownRight size={13} aria-hidden /><span className="sr-only">Part of #{wo.parent.number} </span></span>}
    </>
  );
}

export function CategoryChip({ category: { icon, name, colour, deleted } }: { category: WorkOrder['categories'][number] }) {
  const Icon = categoryIcons[icon as Category['icon']] ?? categoryIcons.tag;
  return <Badge icon={<Icon size={13} style={{ color: `var(--color-c-${colour})` }} aria-hidden />}>{name}{deleted && ' (deleted)'}</Badge>;
}

/** Who the work came from, under its title. */
export function originText({ request, automation, plan, createdBy }: Pick<WorkOrder, 'request' | 'automation' | 'plan' | 'createdBy'>): string {
  if (plan) return `From ${plan.name}`;
  return automation ? `Made by ${automation.name}` : `Requested by ${request?.by || (createdBy?.name ?? 'someone')}`;
}

/** A work order as listed on the pages of other records. */
export function WorkOrderLine({ wo, to }: { wo: WorkOrder; to: To }) {
  const { dayOf } = useFormat();
  const names = wo.categories.map((c) => c.name);
  return (
    <Link to={to} className="flex items-center gap-3 border-b border-line px-4 py-4 hover:bg-row">
      <IconTile icon={Inbox} src={wo.pictures?.[0]?.thumbnailUrl} size={32} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5"><TitleMarks wo={wo} /><span className="truncate">{wo.title}</span></span>
        <span className="block truncate text-[13px] text-muted">
          {wo.status === 'done' && wo.completedAt ? `Completed by ${wo.completedBy?.name ?? 'someone'} (${dayOf(wo.completedAt)})` : originText(wo)}
        </span>
        <span className="text-[13px]"><StatusText status={wo.status} size={13} /></span>
      </span>
      <span className="flex max-w-[45%] flex-col items-end gap-0.5 text-[13px]">
        {names.length > 0 && <span className="max-w-full truncate font-medium text-accent">{names.slice(0, 3).join(', ')}{names.length > 3 && `, +${names.length - 3}`}</span>}
        <span className="text-muted">#{wo.number}</span>
        <PriorityBadge priority={wo.priority} />
      </span>
    </Link>
  );
}
