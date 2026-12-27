import { ArrowRightLeft, ClipboardCheck, PackagePlus, ReceiptText, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { MoveReason, Part, StockMove } from '@shared/contracts/part';
import { useFormat, useMoney } from '../../format';
import { Button, IconButton } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CodeLabel, CreatedBy, Detail, Facts, Files, LongText, Pictures, refLinks, Section, teamList } from '../../ui/detail/Detail';
import { useMay } from '../../ui/detail/record';
import { ErrorState, Person, Skeleton, Tabs } from '../../ui/display';
import { signed, units } from '../../ui/form/numbers';
import { LoadMore } from '../../ui/LoadMore';
import { usePages } from '../../ui/usePages';
import { useMayOrder } from '../purchaseorders/common';
import type { OrderStart } from '../purchaseorders/OrderForm';
import { partKind, RestockBadge } from './common';
import { CountDialog, type StockAction, TransferDialog } from './StockDialogs';

type Tab = 'details' | 'history';
const REASON: Record<MoveReason, string> = { initial: 'First entered', used: 'Used', returned: 'Put back', received: 'Received', adjusted: 'Counted', transferred: 'Moved' };

export function PartDetail({ record }: { record: Part }) {
  const may = useMay();
  const money = useMoney();
  const navigate = useNavigate();
  const mayOrder = useMayOrder();
  const [tab, setTab] = useState<Tab>('details');
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState<{ action: StockAction; at?: string } | null>(null);
  const canEdit = may('part', 'edit', record);
  const canTransfer = canEdit && record.stock.some((s) => s.quantity > 0);
  const close = () => setOpen(null);
  const order = () => {
    const { id, name, stock, unitCostCents } = record;
    const [only, ...others] = record.vendors.filter((v) => !v.deleted);
    const start: OrderStart = { part: { id, name, stock, unitCostCents }, ...(only && !others.length ? { vendor: { id: only.id, name: only.name } } : {}) };
    void navigate('/purchaseorders/create', { state: start });
  };
  return (
    <Detail
      title={record.name}
      subtitle={<p className="flex items-center gap-2 pt-1 text-[13px] text-muted">{units(record.quantity)} in stock{record.needsRestock && <RestockBadge />}</p>}
      actions={
        <>
          {record.needsRestock && mayOrder && <Button variant="outline" size="sm" icon={<ReceiptText size={15} aria-hidden />} onClick={order}>Order</Button>}
          {canEdit && <Button variant="outline" size="sm" icon={<PackagePlus size={15} aria-hidden />} onClick={() => setOpen({ action: 'restock' })}>Restock</Button>}
        </>
      }
      editPath={canEdit ? `/parts/${record.id}/edit` : undefined}
      newWorkOrder={{ parts: [{ id: record.id, name: record.name }] }}
      tabs={<Tabs<Tab> label="Part" value={tab} onChange={setTab} tabs={[{ value: 'details', label: 'Details' }, { value: 'history', label: 'History' }]} />}
      menu={[
        ...(canEdit ? [{ label: 'Adjust Stock', icon: <ClipboardCheck size={16} aria-hidden />, onSelect: () => setOpen({ action: 'adjust' }) }] : []),
        ...(canTransfer ? [{ label: 'Transfer', icon: <ArrowRightLeft size={16} aria-hidden />, onSelect: () => setOpen({ action: 'transfer' }) }] : []),
        ...(may('part', 'delete', record) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []),
      ]}
    >
      <div role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'history' ? <History partId={record.id} /> : (
          <>
            <StockTable part={record} onAction={canEdit ? (action, at) => setOpen({ action, at }) : undefined} />
            <Facts items={[
              ['Unit Cost', record.unitCostCents !== null && money(record.unitCostCents)],
              ['Lead Time', record.leadTimeDays !== null && `${record.leadTimeDays} ${record.leadTimeDays === 1 ? 'day' : 'days'}`],
              ['Part Types', record.types.join(', ')],
              ['Assets', refLinks('/assets', record.assets)],
              ['Teams in Charge', teamList(record.teams)],
              ['Vendors', refLinks('/vendors', record.vendors)],
            ]} />
            <LongText title="Description" text={record.description} />
            <Pictures pictures={record.pictures} />
            <Files files={record.files} />
            <CodeLabel code={record.code} />
            <CreatedBy record={record} />
          </>
        )}
      </div>
      {open && (open.action === 'transfer' ? <TransferDialog part={record} at={open.at} onClose={close} /> : <CountDialog part={record} at={open.at} action={open.action} onClose={close} />)}
      <DeleteDialog kind={partKind} record={record} open={deleting} onClose={() => setDeleting(false)} />
    </Detail>
  );
}

function StockTable({ part: { stock }, onAction }: { part: Part; onAction?: ((action: StockAction, at: string) => void) | undefined }) {
  if (!stock.length) return <Section title="Stock by Location"><p className="text-muted">No location has been chosen for this part.</p></Section>;
  return (
    <Section title="Stock by Location">
      <div className="overflow-x-auto rounded border border-line">
        <table className="w-full min-w-[560px] text-left">
          <thead>
            <tr className="border-b border-line">
              {['Location', 'Area', 'Units in Stock', 'Minimum', 'Maximum'].map((h) => <th key={h} scope="col" className="px-4 py-2.5 font-medium text-muted">{h}</th>)}
              {onAction && <th scope="col"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {stock.map((s) => (
              <tr key={s.location.id} className="h-12 border-b border-line last:border-b-0">
                <td className="px-4">{refLinks('/locations', [s.location])}</td>
                <td className="px-4">{s.area || '—'}</td>
                <td className="px-4"><span className={s.quantity < 0 ? 'font-semibold text-danger' : s.needsRestock ? 'font-semibold text-c-orange' : undefined}>{s.quantity}</span></td>
                <td className="px-4">{s.minimum ?? '—'}</td>
                <td className="px-4">{s.maximum ?? '—'}</td>
                {onAction && (
                  <td className="px-2 text-right whitespace-nowrap">
                    {s.quantity > 0 && <IconButton label={`Transfer from ${s.location.name}`} onClick={() => onAction('transfer', s.location.id)}><ArrowRightLeft size={16} aria-hidden /></IconButton>}
                    <IconButton label={`Adjust stock at ${s.location.name}`} onClick={() => onAction('adjust', s.location.id)}><ClipboardCheck size={16} aria-hidden /></IconButton>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function History({ partId }: { partId: string }) {
  const { dateTime } = useFormat();
  const list = usePages<StockMove>(['parts', 'moves', partId], `/parts/${partId}/moves`, {}, 25);
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data) return <Skeleton />;
  if (!list.items.length) return <p className="px-2 py-6 text-muted">The stock of this part has not changed yet.</p>;
  return (
    <>
      <ul>
        {list.items.map((m) => (
          <li key={m.id} className="flex flex-col gap-1 border-b border-line px-2 py-4">
            <span className="flex items-center justify-between gap-4">
              <span><span className="font-semibold">{m.change > 0 && '+'}{signed(m.change)}</span> {REASON[m.reason]}</span>
              <span className="text-[13px] text-muted">{dateTime(m.at)}</span>
            </span>
            <span className="text-muted">{m.after} left at {m.location.name}{m.workOrder && <>, for <Link to={`/workorders/${m.workOrder.id}`} className="text-accent hover:underline">#{m.workOrder.number}</Link></>}{m.purchaseOrder && <>, with order <Link to={`/purchaseorders/${m.purchaseOrder.id}`} className="text-accent hover:underline">#{m.purchaseOrder.number}</Link></>}</span>
            {m.note && <p className="whitespace-pre-line wrap-anywhere">{m.note}</p>}
            {m.by && <span className="text-[13px] text-muted"><Person person={m.by} size={16} /></span>}
          </li>
        ))}
      </ul>
      <LoadMore list={list} />
    </>
  );
}
