import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { WORKORDER_STATUSES, type WorkOrder, type WorkOrderRef, type WorkOrderStatus } from '@shared/contracts/workorder';
import { api, messageOf, refresh, useCan } from '../../api';
import { cx } from '../../ui/cx';
import { type Kind, recordQuery } from '../../ui/detail/record';
import { Menu } from '../../ui/overlays';
import { useToast } from '../../ui/toast';
import { STATUS, StatusText } from '../../ui/workorder';
import { answersSaved } from './answers';

export const kind: Kind = { entity: 'workorder', name: 'Work Order', path: '/workorders', resource: 'workorders' };

type HasStatus = Pick<WorkOrder, 'id' | 'title' | 'status'> & { subs?: WorkOrderRef[] };

/** Marking work Done can finish its subs and create the next repeat, which is worth saying. */
function alsoHappened(before: HasStatus, saved: WorkOrder): string {
  const closed = before.subs?.filter((s) => s.status !== 'done').length ?? 0;
  return [
    closed && `${closed} ${closed === 1 ? 'sub-work order was' : 'sub-work orders were'} marked Done too.`,
    saved.next && `#${saved.next.number} is next.`,
  ].filter(Boolean).join(' ');
}

/** Shows the new status at once, and goes back with the reason if it could not be saved. */
function useStatus(wo: HasStatus, onRefused?: () => void) {
  const client = useQueryClient();
  const toast = useToast();
  const [wanted, setWanted] = useState<WorkOrderStatus | null>(null);
  const change = async (status: WorkOrderStatus) => {
    if (wanted || status === wo.status) return;
    setWanted(status);
    try {
      if (status === 'done') await answersSaved(client, wo.id);
      const saved = await api<WorkOrder>(`/workorders/${wo.id}/status`, { method: 'POST', body: { status } });
      client.setQueryData(recordQuery(kind, wo.id).queryKey, saved);
      refresh(client, 'workorder');
      const also = status === 'done' && alsoHappened(wo, saved);
      if (also) toast(also);
    } catch (err) {
      toast(messageOf(err), 'error');
      if (status === 'done') onRefused?.();
    } finally {
      setWanted(null);
    }
  };
  return { status: wanted ?? wo.status, change };
}

const CHIP: Record<WorkOrderStatus, string> = {
  open: 'border-line bg-white',
  on_hold: 'border-transparent bg-warn-tint',
  in_progress: 'border-transparent bg-tint',
  done: 'border-transparent bg-t-green',
};

/** The small status button on a row. */
export function StatusMenu({ wo, className }: { wo: HasStatus; className?: string }) {
  const { status, change } = useStatus(wo);
  const { label, icon: Icon, text } = STATUS[status];
  return (
    <Menu label="Status" align="start" items={WORKORDER_STATUSES.map((s) => {
      const { icon: I, label: name, text: colour } = STATUS[s];
      return { label: name, icon: <I size={15} className={colour} aria-hidden />, selected: s === status, onSelect: () => void change(s) };
    })} trigger={
      <button type="button" aria-label={`Status of ${wo.title}: ${label}`} className={cx('inline-flex h-6 items-center gap-1.5 rounded border px-1.5 whitespace-nowrap', CHIP[status], className)}>
        <Icon size={12} className={text} aria-hidden />{label}<ChevronDown size={12} className={text} aria-hidden />
      </button>
    } />
  );
}

/** The status, which can be changed by those who may. */
export function StatusCell({ wo }: { wo: HasStatus }) {
  return useCan('workorder.change_status') ? <StatusMenu wo={wo} /> : <StatusText status={wo.status} />;
}

const CHOSEN: Record<WorkOrderStatus, string> = {
  open: 'border-primary bg-primary text-white',
  on_hold: 'border-warn bg-warn text-ink',
  in_progress: 'border-primary bg-primary text-white',
  done: 'border-c-green bg-c-green text-white',
};

export function StatusButtons({ wo, onRefused }: { wo: HasStatus; /** When the work could not be marked Done. */ onRefused?: () => void }) {
  const { status, change } = useStatus(wo, onRefused);
  return <StatusChoices value={status} options={WORKORDER_STATUSES} onChange={(s) => void change(s)} />;
}

/** The large status buttons. Each is reached with Tab, so arrow keys cannot finish work by accident. */
export function StatusChoices({ value: status, options, onChange }: { value: WorkOrderStatus; options: readonly WorkOrderStatus[]; onChange(s: WorkOrderStatus): void }) {
  return (
    <div role="radiogroup" aria-label="Status" className="flex flex-wrap gap-2 max-md:grid max-md:w-full max-md:grid-cols-4">
      {options.map((s) => {
        const { label, icon: Icon } = STATUS[s];
        return (
          <button key={s} type="button" role="radio" aria-checked={s === status} onClick={() => onChange(s)}
            className={cx('flex h-[60px] w-[90px] flex-col items-center justify-center gap-1 rounded border text-[13px] font-medium max-md:h-[68px] max-md:w-auto max-md:text-[12px] max-md:leading-tight', s === status ? CHOSEN[s] : 'border-line bg-white text-accent hover:bg-hover')}>
            <Icon size={20} aria-hidden />{label}
          </button>
        );
      })}
    </div>
  );
}
