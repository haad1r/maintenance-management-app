import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Procedure, ProcedureVersion } from '@shared/contracts/procedure';
import { fieldsOf } from '@shared/procedure';
import { api } from '../../api';
import { useFormat } from '../../format';
import { Button } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, LongText, refLinks, Section } from '../../ui/detail/Detail';
import { type Kind, useMay } from '../../ui/detail/record';
import { WorkOrderHistory } from '../../ui/detail/WorkOrderHistory';
import { ErrorState, Skeleton, Tabs } from '../../ui/display';
import { Dialog } from '../../ui/overlays';
import { ProcedureView } from '../../ui/procedure/ProcedureView';

export const kind: Kind = { entity: 'procedure', name: 'Procedure', path: '/procedures', resource: 'procedures' };
const fieldCount = (n: number) => `${n} ${n === 1 ? 'field' : 'fields'}`;

function History({ procedure }: { procedure: Procedure }) {
  const { dateTime } = useFormat();
  const [open, setOpen] = useState<ProcedureVersion | null>(null);
  const { data, error, refetch } = useQuery({ queryKey: ['procedures', 'versions', procedure.id], queryFn: () => api<{ items: ProcedureVersion[] }>(`/procedures/${procedure.id}/versions`) });
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton rows={2} />;
  if (!data.items.length) return <p className="px-2 py-6 text-muted">Nothing has been published yet.</p>;
  return (
    <>
      <ul className="flex flex-col px-2">
        {data.items.map((v) => (
          <li key={v.number} className="flex items-center gap-3 border-b border-line py-3">
            <span className="flex-1"><span className="font-semibold">Version {v.number}</span><span className="block text-[13px] text-muted">Published{v.publishedBy && ` by ${v.publishedBy.name}`} on {dateTime(v.publishedAt)}, {fieldCount(fieldsOf(v.items).length)}</span></span>
            <Button variant="text" size="sm" aria-label={`View version ${v.number}`} onClick={() => setOpen(v)}>View</Button>
          </li>
        ))}
      </ul>
      <Dialog wide open={!!open} onClose={() => setOpen(null)} title={`${procedure.name}, version ${open?.number ?? ''}`}>{open && <ProcedureView items={open.items} named={open} />}</Dialog>
    </>
  );
}

export function ProcedureDetail({ record: p }: { record: Procedure }) {
  const may = useMay();
  const [tab, setTab] = useState<'fields' | 'details' | 'history'>('fields');
  const [deleting, setDeleting] = useState(false);
  // What people will fill in, with nested procedures in place. A draft has only what was typed so far.
  const versions = useQuery({ queryKey: ['procedures', 'versions', p.id], queryFn: () => api<{ items: ProcedureVersion[] }>(`/procedures/${p.id}/versions`), enabled: p.items.some((i) => i.type === 'procedure') });
  const full = versions.data?.items[0];
  return (
    <Detail
      title={p.name}
      editPath={may('procedure', 'edit', p) ? `/procedures/${p.id}/edit` : undefined}
      menu={may('procedure', 'delete', p) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
      tabs={<Tabs<typeof tab> fill label="Procedure" value={tab} onChange={setTab} tabs={[{ value: 'fields', label: 'Fields' }, { value: 'details', label: 'Details' }, { value: 'history', label: 'History' }]} />}
      {...(p.publishedVersion ? { newWorkOrder: { procedure: { id: p.id, name: p.name } } } : {})}
    >
      {tab === 'fields' && <div className="px-2 py-2">{p.items.length ? <ProcedureView items={full?.items ?? p.items} named={full ?? p} /> : <p className="text-muted">This draft has no fields yet.</p>}</div>}
      {tab === 'details' && (
        <>
          <LongText title="Description" text={p.description} />
          <Facts items={[['Scoring', p.scoring ? (p.goal ? `On, with a goal of ${p.goal}%` : 'On') : 'Off'], ['Version', p.publishedVersion ?? 'Draft']]} />
          <Facts items={[['Categories', refLinks('/tags', p.categories)], ['Teams in Charge', p.inCharge.map((t) => t.name).join(', ')], ['Locations', refLinks('/locations', p.locations)], ['Assets', refLinks('/assets', p.assets)]]} />
          <CreatedBy record={p} />
        </>
      )}
      {tab === 'history' && <><Section title="Versions"><History procedure={p} /></Section>{p.publishedVersion && <WorkOrderHistory subject="procedure" id={p.id} />}</>}
      <DeleteDialog kind={kind} record={p} open={deleting} onClose={() => setDeleting(false)} description={p.publishedVersion ? 'Work orders that already have it keep it.' : 'This draft is lost for good.'} />
    </Detail>
  );
}
