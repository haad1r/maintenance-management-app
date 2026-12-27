import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Meter, Reading } from '@shared/contracts/meter';
import { inWords, valueText } from '@shared/meters';
import { useCan, useMe } from '../../api';
import { useFormat } from '../../format';
import { Button, IconButton } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, Files, LongText, Pictures, refLinks, Section } from '../../ui/detail/Detail';
import { type Prefill, useMay } from '../../ui/detail/record';
import { ErrorState, Person, Skeleton } from '../../ui/display';
import { LoadMore } from '../../ui/LoadMore';
import { refItem } from '../../ui/pickers/sources';
import { usePages } from '../../ui/usePages';
import { meterKind, ReadingOverdue } from './common';
import { ReadingDialog } from './ReadingDialog';
import { ReadingsChart } from './ReadingsChart';

export function MeterDetail({ record }: { record: Meter }) {
  const may = useMay();
  const { day, dateTime } = useFormat();
  const canRecord = useCan('meter.record');
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState<{ reading?: Reading } | null>(null);
  const prefill: Prefill = {
    ...(record.asset && !record.asset.deleted ? { asset: refItem(record.asset) } : {}),
    ...(record.location && !record.location.deleted ? { location: refItem(record.location) } : {}),
  };
  return (
    <Detail
      title={record.name}
      subtitle={record.overdue && <p className="pt-1"><ReadingOverdue /></p>}
      actions={canRecord && <Button variant="outline" size="sm" icon={<Plus size={15} aria-hidden />} onClick={() => setOpen({})}>Add Reading</Button>}
      editPath={may('meter', 'edit', record) ? `/meters/${record.id}/edit` : undefined}
      newWorkOrder={prefill}
      menu={may('meter', 'delete', record) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
    >
      <Facts items={[
        ['Last Reading', record.last && valueText(record.last.value, record.unit)],
        ['Read On', record.last && dateTime(record.last.at)],
        ['Reading Frequency', record.frequency && inWords(record.frequency)],
        ['Next Reading', record.nextDue && day(record.nextDue)],
        ['Asset', record.asset && refLinks('/assets', [record.asset])],
        ['Location', record.location && refLinks('/locations', [record.location])],
      ]} />
      <Readings meter={record} onEdit={(reading) => setOpen({ reading })} />
      <LongText title="Description" text={record.description} />
      <Pictures pictures={record.pictures} />
      <Files files={record.files} />
      <CreatedBy record={record} />
      {open && <ReadingDialog meter={record} reading={open.reading} onClose={() => setOpen(null)} />}
      <DeleteDialog kind={meterKind} record={record} open={deleting} onClose={() => setDeleting(false)} />
    </Detail>
  );
}

function Readings({ meter, onEdit }: { meter: Meter; onEdit(reading: Reading): void }) {
  const { dateTime } = useFormat();
  const { user, permissions } = useMe();
  const list = usePages<Reading>(['meters', 'readings', meter.id], `/meters/${meter.id}/readings`, {}, 50);
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data) return <Skeleton />;
  if (!list.items.length) return <Section title="Readings"><p className="text-muted">This meter has not been read yet.</p></Section>;
  const mayChange = (r: Reading) => !(r.answer && r.workOrder) && (permissions.includes('meter.edit_any') || (r.by?.id === user.id && permissions.includes('meter.record')));
  return (
    <Section title={`Readings (${list.total})`}>
      <ReadingsChart name={meter.name} unit={meter.unit} readings={list.items} />
      <ul>
        {list.items.map((r) => (
          <li key={r.id} className="flex items-center gap-3 border-t border-line py-3">
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-semibold">{r.value.toLocaleString('en-US', { maximumFractionDigits: 3 })}</span>
              {r.note && <span className="whitespace-pre-line wrap-anywhere">{r.note}</span>}
              {r.workOrder && <span>On <Link to={`/workorders/${r.workOrder.id}`} className="text-accent hover:underline">#{r.workOrder.number}</Link></span>}
            </span>
            <span className="flex flex-col items-end gap-1 text-[13px] text-muted"><span>{dateTime(r.at)}</span>{r.by && <Person person={r.by} size={16} />}</span>
            {mayChange(r) && <IconButton label={`Edit reading of ${dateTime(r.at)}`} onClick={() => onEdit(r)}><Pencil size={15} aria-hidden /></IconButton>}
          </li>
        ))}
      </ul>
      <LoadMore list={list} />
    </Section>
  );
}
