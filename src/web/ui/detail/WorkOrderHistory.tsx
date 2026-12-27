import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { format, formatISO, parseISO, subDays } from 'date-fns';
import { Inbox, Settings } from 'lucide-react';
import { useState } from 'react';
import type { HistoryWeek, WorkOrder } from '@shared/contracts/workorder';
import { api, useCan } from '../../api';
import { useFormat } from '../../format';
import { IconButton } from '../controls';
import { cx } from '../cx';
import { EmptyState, ErrorState, Skeleton } from '../display';
import { LoadMore } from '../LoadMore';
import { Popover } from '../overlays';
import { usePages } from '../usePages';
import { useRemembered } from '../remembered';
import { WorkOrderLine } from '../workorder';
import { Section } from './Detail';
import { HistoryChart, HistoryTable } from './HistoryChart';

const RANGES = [
  { days: 49, label: 'Last 7 Weeks' },
  { days: 91, label: 'Last 3 Months' },
  { days: 182, label: 'Last 6 Months' },
  { days: 364, label: 'Last Year' },
];

/** Weekly numbers and the latest work orders for one record. */
export function WorkOrderHistory({ subject, id }: { subject: 'location' | 'asset' | 'category' | 'vendor' | 'procedure' | 'customer'; id: string }) {
  return useCan('workorder.view') ? <History subject={subject} id={id} /> : null;
}

function History({ subject, id }: { subject: 'location' | 'asset' | 'category' | 'vendor' | 'procedure' | 'customer'; id: string }) {
  const { today } = useFormat();
  const [days, setDays] = useRemembered('history-days', RANGES[0]!.days);
  const [asTable, setAsTable] = useRemembered('history-table', false);
  const [open, setOpen] = useState(false);
  const to = today();
  const from = formatISO(subDays(parseISO(to), days), { representation: 'date' });
  const weeks = useQuery({
    queryKey: ['workorders', 'history', subject, id, from, to],
    queryFn: () => api<{ weeks: HistoryWeek[] }>(`/workorders/history?${new URLSearchParams({ subjectType: subject, subjectId: id, from, to })}`),
    placeholderData: keepPreviousData,
  });
  const orders = usePages<WorkOrder>(['workorders', 'about', subject, id], '/workorders', { filter: [{ field: subject, op: 'in', values: [id] }], sort: 'createdAt:desc' }, 5);
  const error = orders.error ?? weeks.error;

  if (error) return <Section title="Work Order History"><ErrorState error={error} onRetry={() => (void orders.refetch(), void weeks.refetch())} /></Section>;
  if (!orders.data || !weeks.data) return <Section title="Work Order History"><Skeleton rows={2} /></Section>;
  if (!orders.total) return <Section title="Work Order History"><div className="rounded border border-line"><EmptyState icon={Inbox} title={`There are no work orders for this ${subject}`} /></div></Section>;
  const option = 'rounded px-3 py-2 text-left hover:bg-hover';
  return (
    <Section title="Work Order History" side={
      <span className="flex items-center gap-1">
        {format(parseISO(from), 'MMM d')} - {format(parseISO(to), 'MMM d')}
        <Popover label="Chart settings" align="end" className="w-52" open={open} onOpenChange={setOpen} trigger={<IconButton label="Chart settings"><Settings size={16} aria-hidden /></IconButton>}>
          <div className="flex flex-col p-2">
            {RANGES.map((r) => <button key={r.days} type="button" aria-pressed={days === r.days} onClick={() => (setDays(r.days), setOpen(false))} className={cx(option, days === r.days && 'font-semibold text-primary')}>{r.label}</button>)}
            <hr className="my-2 border-line" />
            <button type="button" className={option} onClick={() => (setAsTable(!asTable), setOpen(false))}>{asTable ? 'Show as Chart' : 'Show as Table'}</button>
          </div>
        </Popover>
      </span>
    }>
      {weeks.data.weeks.length > 0 && (asTable ? <HistoryTable weeks={weeks.data.weeks} /> : <HistoryChart weeks={weeks.data.weeks} />)}
      <div className="border-t border-line">
        {orders.items.map((wo) => <WorkOrderLine key={wo.id} wo={wo} to={`/workorders/${wo.id}`} />)}
        <LoadMore list={orders} />
      </div>
    </Section>
  );
}
