import { useQueryClient } from '@tanstack/react-query';
import { AppWindow, Signature, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { isEmail } from '@shared/contracts/portal';
import { declineRequest, type WorkRequest } from '@shared/contracts/request';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button, TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, Files, LongText, Pictures, refLinks } from '../../ui/detail/Detail';
import { recordQuery, useMay } from '../../ui/detail/record';
import { Badge } from '../../ui/display';
import { Dialog, SplitButton } from '../../ui/overlays';
import { REQUEST_STATUS } from '../../ui/RequestStatus';
import { useToast } from '../../ui/toast';
import { PRIORITY, PriorityMark, StatusText } from '../../ui/workorder';
import { useTemplates } from '../templates/ChooseTemplate';
import { kind } from './RequestForm';

function DeclineDialog({ request, open, onClose }: { request: WorkRequest; open: boolean; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const decline = async () => {
    const checked = declineRequest.safeParse({ reason });
    if (!checked.success) return setError(checked.error.issues[0]!.message);
    setPending(true);
    setError('');
    try {
      const saved = await api<WorkRequest>(`/requests/${request.id}/decline`, { method: 'POST', body: checked.data });
      client.setQueryData(recordQuery(kind, request.id).queryKey, saved);
      refresh(client, 'request');
      toast('Request declined');
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Decline this request?" description="The person who asked will see your reason." footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button variant="danger" pending={pending} onClick={() => void decline()}>Decline</Button>
      </>
    }>
      <TextArea label="Reason" value={reason} onChange={setReason} error={error} />
    </Dialog>
  );
}

export function RequestDetail({ record: r }: { record: WorkRequest }) {
  const may = useMay();
  const navigate = useNavigate();
  const { dayOf } = useFormat();
  const canDecide = useCan('request.decide');
  const quotes = useCan('quote.create');
  const seesCustomers = useCan('customer.view');
  const canCreate = useCan('workorder.create');
  const canOpen = useCan('workorder.view');
  const seesAutomations = useCan('automation.view');
  const deletesAny = useCan('request.delete_any');
  const opens = { location: useCan('location.view'), asset: useCan('asset.view') };
  const [dialog, setDialog] = useState<'delete' | 'decline' | null>(null);
  const templates = useTemplates((template) => void navigate('/workorders/create', { state: { request: r, template } }));
  const pending = r.status === 'pending';
  const place = (what: 'location' | 'asset') => r[what] && (opens[what] ? refLinks(`/${what}s`, [r[what]]) : r[what].name);
  const { workOrder } = r;
  return (
    <Detail title={r.title} editPath={pending && may('request', 'edit', r) ? `/requests/${r.id}/edit` : undefined}
      menu={[
        ...(pending && quotes ? [{ label: 'Create Quote', icon: <Signature size={16} aria-hidden />, onSelect: () => void navigate('/quotes/create', { state: { request: r } }) }] : []),
        ...(may('request', 'delete', r) && (pending || deletesAny) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDialog('delete') }] : []),
      ]}
      footer={pending && canDecide && (
        <>
          <Button variant="danger-text" className="-ml-2" onClick={() => setDialog('decline')}>Decline Request</Button>
          {canCreate && <span className="ml-auto"><SplitButton items={templates.items} menuLabel="More ways to create" onClick={() => void navigate('/workorders/create', { state: { request: r } })}>Create Work Order</SplitButton></span>}
        </>
      )}>
      {r.portal && <p className="mx-2 flex items-center gap-3 rounded border border-line bg-canvas px-3 py-2.5"><AppWindow size={18} className="shrink-0 text-accent" aria-hidden /><span>Sent through the <strong className="font-semibold">{r.portal.name}</strong> portal.</span></p>}
      <Facts items={[['Status', <span key="s" className="text-muted">{REQUEST_STATUS[r.status].label}</span>], ['Location', place('location')], ['Asset', place('asset')], ['Customer', r.customer && (seesCustomers ? refLinks('/customers', [r.customer]) : r.customer.name)], ['Priority', r.priority !== 'none' && <Badge icon={<PriorityMark priority={r.priority} />}>{PRIORITY[r.priority].label}</Badge>]]} />
      {workOrder && (
        <Facts items={[
          ['Work Order', workOrder.deleted ? <span className="text-muted">#{workOrder.number} (deleted)</span> : canOpen ? <Link to={`/workorders/${workOrder.id}`} className="text-accent hover:underline">#{workOrder.number}</Link> : `#${workOrder.number}`],
          ['Progress', !workOrder.deleted && <StatusText status={workOrder.status} />],
        ]} />
      )}
      <Facts items={[['Made By Automation', r.automation && (seesAutomations ? refLinks('/automations', [r.automation]) : r.automation.name)]]} />
      <LongText title="Reason" text={r.declineReason ?? ''} />
      <Facts items={[[r.status === 'declined' ? 'Declined By' : 'Approved By', r.decidedBy && r.decidedAt && `${r.decidedBy.name}, ${dayOf(r.decidedAt)}`]]} />
      <LongText title="Description" text={r.description} />
      <Facts items={[['Contact Information', isEmail(r.contact) ? <a href={`mailto:${r.contact}`} className="text-accent hover:underline">{r.contact}</a> : r.contact]]} />
      <Pictures pictures={r.pictures} />
      <Files files={r.files} />
      <CreatedBy record={r} />
      <DeclineDialog request={r} open={dialog === 'decline'} onClose={() => setDialog(null)} />
      <DeleteDialog kind={kind} record={{ id: r.id, name: r.title }} open={dialog === 'delete'} onClose={() => setDialog(null)} description={workOrder ? 'The work order made for it stays.' : 'This removes the request for everyone.'} />
      {templates.dialog}
    </Detail>
  );
}
