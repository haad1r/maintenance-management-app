import { useQueryClient } from '@tanstack/react-query';
import { Ban, PackageCheck, Printer, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { type PurchaseOrder, rejectPurchaseOrder } from '@shared/contracts/purchaseorder';
import type { OrderStatus } from '@shared/purchasing';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Button, TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, Files, LongText, refLinks, Section } from '../../ui/detail/Detail';
import { recordQuery, useMay } from '../../ui/detail/record';
import { Person } from '../../ui/display';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { Dialog } from '../../ui/overlays';
import { useToast } from '../../ui/toast';
import { isWaiting, OrderBadge, orderKind } from './common';
import { Items } from './Items';
import { ReceiveDialog } from './ReceiveDialog';

type Step = 'approve' | 'reject' | 'cancel' | 'complete';

/** Takes the order a step further, and shows how it is now, also after a refusal. */
function useStep(order: PurchaseOrder) {
  const client = useQueryClient();
  const toast = useToast();
  return async (step: Step, body: object, done: string) => {
    try {
      client.setQueryData(recordQuery(orderKind, order.id).queryKey, await api<PurchaseOrder>(`/purchaseorders/${order.id}/${step}`, { method: 'POST', body }));
      toast(done);
    } finally {
      void refresh(client, 'purchaseorder');
    }
  };
}

function RejectDialog({ order, onClose }: { order: PurchaseOrder; onClose(): void }) {
  const step = useStep(order);
  const form = useDialogForm({
    start: { reason: '' },
    toInput: ({ reason }) => ({ version: order.version, reason }),
    schema: rejectPurchaseOrder,
    send: (body) => step('reject', body, 'Order rejected'),
    onDone: onClose,
  });
  return (
    <FormDialog title="Reject this order?" description="The person who asked will see your reason." action="Reject" form={form} onClose={onClose}>
      <TextArea label="Reason" maxLength={1000} value={form.values.reason} onChange={(x) => form.set('reason', x)} error={form.errors.reason} />
    </FormDialog>
  );
}

const ASK = {
  cancel: { title: 'Cancel this order?', description: 'Nothing more can be received for it. This cannot be undone.', action: 'Cancel Order', done: 'Order cancelled' },
  complete: { title: 'Complete this order?', description: 'Nothing more can be received for it, even if items are missing. This cannot be undone.', action: 'Complete', done: 'Order completed' },
};

function AskDialog({ order, what, onClose }: { order: PurchaseOrder; what: 'cancel' | 'complete'; onClose(): void }) {
  const step = useStep(order);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const { title, description, action, done } = ASK[what];
  const run = async () => {
    setPending(true);
    setError('');
    try {
      await step(what, {}, done);
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={title} description={description} footer={
      <>
        <Button variant="text" onClick={onClose}>Back</Button>
        <Button variant={what === 'cancel' ? 'danger' : 'primary'} pending={pending} onClick={() => void run()}>{action}</Button>
      </>
    }>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}

export function OrderDetail({ record: o }: { record: PurchaseOrder }) {
  const may = useMay();
  const navigate = useNavigate();
  const toast = useToast();
  const step = useStep(o);
  const { day, dateTime } = useFormat();
  const money = useMoney();
  const seesVendors = useCan('vendor.view');
  const [dialog, setDialog] = useState<'reject' | 'cancel' | 'complete' | 'receive' | 'delete' | null>(null);
  const [approving, setApproving] = useState(false);
  const can = (to: OrderStatus) => o.moves.includes(to);
  const close = () => setDialog(null);
  const approve = async () => {
    setApproving(true);
    try {
      await step('approve', { version: o.version }, 'Order approved');
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setApproving(false);
    }
  };
  const closed = o.status === 'complete' || o.status === 'cancelled';
  const decided = o.status === 'rejected' ? 'Rejected By' : 'Approved By';
  const footer = (can('approved') || can('fulfilled') || can('complete')) && (
    <div className="flex w-full items-center justify-end gap-2">
      {can('rejected') && <Button variant="danger-text" className="mr-auto -ml-2" onClick={() => setDialog('reject')}>Reject</Button>}
      {can('approved') && <Button pending={approving} onClick={() => void approve()}>Approve</Button>}
      {can('complete') && <Button variant={can('fulfilled') ? 'outline' : 'primary'} onClick={() => setDialog('complete')}>Complete</Button>}
      {can('fulfilled') && <Button icon={<PackageCheck size={17} aria-hidden />} onClick={() => setDialog('receive')}>Receive Items</Button>}
    </div>
  );
  return (
    <Detail
      title={o.title}
      subtitle={<p className="flex items-center gap-2 pt-1 text-[13px] text-muted">#{o.number}<OrderBadge status={o.status} /></p>}
      editPath={!closed && may('purchaseorder', 'edit', o) ? `/purchaseorders/${o.id}/edit` : undefined}
      menu={[
        { label: 'Print', icon: <Printer size={16} aria-hidden />, onSelect: () => void navigate(`/purchaseorders/${o.id}/print`) },
        ...(can('cancelled') ? [{ label: 'Cancel Order', icon: <Ban size={16} aria-hidden />, onSelect: () => setDialog('cancel') }] : []),
        ...(may('purchaseorder', 'delete', o) && !o.receipts.length ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDialog('delete') }] : []),
      ]}
      footer={footer}
    >
      {isWaiting(o) && <p className="mx-2 rounded bg-warn-tint px-4 py-3">Waiting for approval by {o.approvers.length ? o.approvers.map((p) => p.name).join(' or ') : 'an Administrator'}.</p>}
      <LongText title="Reason for Rejecting" text={o.rejectReason ?? ''} />
      <Section title="Items"><Items order={o} /></Section>
      {o.receipts.length > 0 && (
        <Section title="Received">
          <ul className="flex flex-col gap-4">
            {o.receipts.map((r) => (
              <li key={r.id} className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-1 text-[13px] text-muted">{dateTime(r.at)}{r.by && <> by <Person person={r.by} size={16} /></>}</span>
                {r.lines.map((l, n) => <span key={n} className="wrap-anywhere">{l.quantity} × {l.name}{l.location && ` to ${l.location.name}`}{l.unitCostCents !== null && <span className="pl-2 text-muted">at {money(l.unitCostCents)} each</span>}</span>)}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Facts items={[
        ['Vendor', o.vendor && (seesVendors ? refLinks('/vendors', [o.vendor]) : o.vendor.name)],
        ['Due Date', o.dueDate && day(o.dueDate)],
        ['Ship To', o.shipTo],
        ['Bill To', o.billTo],
        [decided, o.decidedAt && `${o.decidedBy?.name ?? 'An approval rule'}, ${dateTime(o.decidedAt)}`],
      ]} />
      <LongText title="Notes" text={o.notes} />
      <Files files={o.files} />
      <CreatedBy record={o} />
      {dialog === 'reject' && <RejectDialog order={o} onClose={close} />}
      {dialog === 'receive' && <ReceiveDialog order={o} onClose={close} />}
      {(dialog === 'cancel' || dialog === 'complete') && <AskDialog order={o} what={dialog} onClose={close} />}
      <DeleteDialog kind={orderKind} record={{ id: o.id, name: o.title }} open={dialog === 'delete'} onClose={close} description="This removes the order for everyone." />
    </Detail>
  );
}
