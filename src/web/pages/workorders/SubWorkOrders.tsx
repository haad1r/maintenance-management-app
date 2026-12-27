import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import type { WorkOrder } from '@shared/contracts/workorder';
import { useCan } from '../../api';
import { Section } from '../../ui/detail/Detail';
import { useKeepList } from '../../ui/listpage/state';
import { StatusCell } from './status';

/** The smaller pieces of a work order. Pieces do not have pieces of their own. */
export function SubWorkOrders({ wo }: { wo: WorkOrder }) {
  const keep = useKeepList();
  const canAdd = useCan('workorder.create') && wo.status !== 'done';
  if (wo.parent || (!wo.subs.length && !canAdd)) return null;
  const done = wo.subs.filter((s) => s.status === 'done').length;
  return (
    <Section title={wo.subs.length ? `Sub-Work Orders (${done} of ${wo.subs.length} done)` : 'Sub-Work Orders'}
      side={canAdd && <Link to={keep('/workorders/create')} state={{ subOf: wo }} className="inline-flex items-center gap-1.5 font-medium text-accent hover:underline"><Plus size={16} aria-hidden />Add Sub-Work Order</Link>}>
      {wo.subs.length > 0 && (
        <ul className="rounded border border-line">
          {wo.subs.map((s) => (
            <li key={s.id} className="flex items-center gap-3 border-line px-3 py-2 not-last:border-b">
              <Link to={keep(`/workorders/${s.id}`)} className="min-w-0 flex-1 truncate hover:underline">{s.title} <span className="text-[13px] text-muted">#{s.number}</span></Link>
              <StatusCell wo={s} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
