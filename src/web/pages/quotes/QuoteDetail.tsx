import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Printer, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Customer } from '@shared/contracts/customer';
import { decideQuote, type Quote, quotePath, sendQuote } from '@shared/contracts/quote';
import type { WorkRequest } from '@shared/contracts/request';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Button, Checkbox, TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, LongText, refLinks, Section } from '../../ui/detail/Detail';
import { recordQuery, useMay } from '../../ui/detail/record';
import { Skeleton } from '../../ui/display';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { Dialog } from '../../ui/overlays';
import { useToast } from '../../ui/toast';
import { QuoteBadge, quoteKind, QuoteLines } from './common';

/** Takes the quote a step further, and shows how it is now, also after a refusal. */
function useStep(quote: Quote) {
  const client = useQueryClient();
  const toast = useToast();
  return async (step: 'send' | 'revise' | 'decide', body: object, done: string) => {
    try {
      client.setQueryData(recordQuery(quoteKind, quote.id).queryKey, await api<Quote>(`/quotes/${quote.id}/${step}`, { method: 'POST', body }));
      toast(done);
    } finally {
      void refresh(client, 'quote');
    }
  };
}

function SendForm({ quote, emails, onClose }: { quote: Quote; emails: { name: string; email: string }[]; onClose(): void }) {
  const step = useStep(quote);
  const again = quote.status === 'sent';
  const form = useDialogForm({
    start: { to: again ? [] : emails.map((c) => c.email) },
    toInput: ({ to }) => ({ version: quote.version, emails: to }),
    schema: sendQuote,
    send: (body) => step('send', body, body.emails.length ? 'Quote sent' : 'The link is ready'),
    onDone: onClose,
  });
  const { to } = form.values;
  return (
    <FormDialog title={again ? 'Send Again' : 'Send Quote'} description="The customer gets a link where they can read the quote and approve or deny it. Until it is taken back, it can no longer be changed." action={to.length ? 'Send' : again ? 'Done' : 'Create Link Only'} form={form} onClose={onClose}>
      {emails.length ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="pb-2 font-semibold">Email the link to</legend>
          {emails.map((c) => <Checkbox key={c.email} label={c.name ? `${c.name} (${c.email})` : c.email} checked={to.includes(c.email)} onChange={(on) => form.set('to', on ? [...to, c.email] : to.filter((x) => x !== c.email))} />)}
        </fieldset>
      ) : <p>None of this customer’s contacts has an email address. You can copy the link and send it yourself.</p>}
    </FormDialog>
  );
}

function SendDialog({ quote, onClose }: { quote: Quote; onClose(): void }) {
  const { data, error } = useQuery({ ...recordQuery<Customer>({ entity: 'customer', name: 'Customer', path: '/customers', resource: 'customers' }, quote.customer.id), retry: false });
  if (!data && !error) return <Dialog open onClose={onClose} title="Send Quote"><Skeleton rows={2} /></Dialog>;
  const seen = new Set<string>();
  const emails = (data?.contacts ?? []).filter((c) => c.email && !seen.has(c.email) && seen.add(c.email));
  return <SendForm quote={quote} emails={emails} onClose={onClose} />;
}

function DecideDialog({ quote, status, onClose }: { quote: Quote; status: 'approved' | 'denied'; onClose(): void }) {
  const step = useStep(quote);
  const approves = status === 'approved';
  const form = useDialogForm({
    start: { reason: '' },
    toInput: ({ reason }) => ({ version: quote.version, status, reason }),
    schema: decideQuote,
    send: (body) => step('decide', body, approves ? 'Quote approved' : 'Quote denied'),
    onDone: onClose,
  });
  return (
    <FormDialog title={approves ? 'Mark as approved?' : 'Mark as denied?'} description="For when the customer answered by phone or on paper. Your name is kept with it." action={approves ? 'Mark as Approved' : 'Mark as Denied'} form={form} onClose={onClose}>
      {!approves && <TextArea label="Reason" maxLength={1000} value={form.values.reason} onChange={(x) => form.set('reason', x)} error={form.errors.reason} />}
    </FormDialog>
  );
}

function ReviseDialog({ quote, onClose }: { quote: Quote; onClose(): void }) {
  const step = useStep(quote);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const run = async () => {
    setPending(true);
    setError('');
    try {
      await step('revise', { version: quote.version }, 'The quote is a draft again');
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title="Take this quote back?" description="It becomes a draft that can be changed. The customer’s link stops working, and any answer they gave no longer counts." footer={
      <><Button variant="text" onClick={onClose}>Cancel</Button><Button pending={pending} onClick={() => void run()}>Take Back</Button></>
    }>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}

export function QuoteDetail({ record: q }: { record: Quote }) {
  const may = useMay();
  const navigate = useNavigate();
  const toast = useToast();
  const { day, dateTime } = useFormat();
  const money = useMoney();
  const seesCustomers = useCan('customer.view');
  const seesRequests = useCan('request.view');
  const seesOrders = useCan('workorder.view');
  const createsWork = useCan('workorder.create');
  const [dialog, setDialog] = useState<'send' | 'approved' | 'denied' | 'revise' | 'delete' | null>(null);
  const [opening, setOpening] = useState(false);
  const canEdit = may('quote', 'edit', q);
  const close = () => setDialog(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + quotePath(q.token!));
      toast('Link copied');
    } catch {
      toast('The link could not be copied. Please try again.', 'error');
    }
  };
  const createWork = async () => {
    setOpening(true);
    // Its request says where the work is. Without it, or without permission to see it, the form just starts emptier.
    const request = q.request && seesRequests ? await api<WorkRequest>(`/requests/${q.request.id}`).catch(() => null) : null;
    void navigate('/workorders/create', { state: { quote: q, ...(request?.status === 'pending' ? { request } : {}) } });
  };
  const footer = canEdit && q.status === 'draft' ? <Button className="ml-auto" onClick={() => setDialog('send')}>Send Quote</Button>
    : canEdit && q.status === 'sent' ? (
      <div className="flex w-full items-center justify-end gap-2">
        <Button variant="danger-text" className="mr-auto -ml-2" onClick={() => setDialog('denied')}>Mark as Denied</Button>
        <Button variant="outline" onClick={() => setDialog('send')}>Send Again</Button>
        <Button onClick={() => setDialog('approved')}>Mark as Approved</Button>
      </div>
    ) : q.status === 'approved' && !q.workOrder && createsWork && <Button className="ml-auto" pending={opening} onClick={() => void createWork()}>Create Work Order</Button>;
  const who = q.decidedBy?.name ?? (q.signedName ? `${q.signedName}, through the link` : 'Someone who has left');
  return (
    <Detail
      title={q.title}
      subtitle={<p className="flex items-center gap-2 pt-1 text-[13px] text-muted">#{q.number}<QuoteBadge status={q.status} />{q.expired && <span className="font-medium text-danger">Expired</span>}</p>}
      editPath={canEdit && q.status === 'draft' ? `/quotes/${q.id}/edit` : undefined}
      menu={[
        { label: 'Print', icon: <Printer size={16} aria-hidden />, onSelect: () => void navigate(`/quotes/${q.id}/print`) },
        ...(q.token ? [{ label: 'Copy Customer Link', icon: <Link2 size={16} aria-hidden />, onSelect: () => void copy() }] : []),
        ...(canEdit && q.status !== 'draft' && !q.workOrder ? [{ label: 'Take Back for Changes', icon: <Undo2 size={16} aria-hidden />, onSelect: () => setDialog('revise') }] : []),
        ...(may('quote', 'delete', q) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDialog('delete') }] : []),
      ]}
      footer={footer}
    >
      <LongText title="Reason for Denying" text={q.denyReason} />
      <Section title="Items"><QuoteLines quote={q} money={money} /></Section>
      <Facts items={[
        ['Customer', seesCustomers ? refLinks('/customers', [q.customer]) : q.customer.name],
        ['Valid Until', q.validUntil && day(q.validUntil)],
        ['Purchase Order Number', q.customerOrderNumber],
        ['For Request', q.request && (seesRequests ? <Link to={`/requests/${q.request.id}`} className="text-accent hover:underline">#{q.request.number}</Link> : `#${q.request.number}`)],
        ['Work Order', q.workOrder && (seesOrders ? <Link to={`/workorders/${q.workOrder.id}`} className="text-accent hover:underline">#{q.workOrder.number}</Link> : `#${q.workOrder.number}`)],
        ['Sent', q.sentAt && dateTime(q.sentAt)],
        [q.status === 'denied' ? 'Denied By' : 'Approved By', q.decidedAt && `${who}, ${dateTime(q.decidedAt)}`],
      ]} />
      {q.signature && <Section title="Signature"><img src={q.signature.url} alt={`Signature of ${q.signedName ?? 'the customer'}`} className="max-h-24 self-start rounded border border-line bg-white p-2" /></Section>}
      <LongText title="Terms" text={q.terms} />
      <LongText title="Notes (not shown to the customer)" text={q.notes} />
      <CreatedBy record={q} />
      {dialog === 'send' && <SendDialog quote={q} onClose={close} />}
      {(dialog === 'approved' || dialog === 'denied') && <DecideDialog quote={q} status={dialog} onClose={close} />}
      {dialog === 'revise' && <ReviseDialog quote={q} onClose={close} />}
      <DeleteDialog kind={quoteKind} record={{ id: q.id, name: q.title }} open={dialog === 'delete'} onClose={close} description="This removes the quote for everyone, and the customer’s link stops working." />
    </Detail>
  );
}
