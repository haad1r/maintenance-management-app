import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheckBig, CircleX } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { answerQuote, type PublicQuote } from '@shared/contracts/quote';
import { api, ApiError } from '../../api';
import { formatsOf, moneyIn } from '../../format';
import { Button, Input, TextArea } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { SignaturePad } from '../../ui/procedure/SignaturePad';
import { cardClass, PublicOwner, PublicPage } from '../portal/PublicPage';
import { QuoteLines } from '../quotes/common';

type Answer = (input: object) => Promise<void>;

function ApproveDialog({ quote, answer, onClose }: { quote: PublicQuote; answer: Answer; onClose(): void }) {
  const form = useDialogForm({
    start: { name: '', customerOrderNumber: quote.customerOrderNumber, signature: undefined as string | undefined },
    toInput: (v) => ({ ...v, status: 'approved', version: quote.version }),
    schema: answerQuote,
    send: answer,
    onDone: onClose,
  });
  const { values: v, errors: e, set } = form;
  return (
    <FormDialog title="Approve Quote" action="Approve" form={form} onClose={onClose}>
      <Input label="Your Name" required autoComplete="name" maxLength={100} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <Input label="Your Purchase Order Number" maxLength={100} value={v.customerOrderNumber} onChange={(x) => set('customerOrderNumber', x)} error={e.customerOrderNumber} />
      <div className="flex flex-col gap-2">
        <span className="font-semibold">Signature <span className="font-normal text-muted">(Required)</span></span>
        {v.signature ? (
          <div className="flex items-center gap-4"><img src={v.signature} alt="Your signature" className="h-20 rounded border border-line bg-white" /><Button variant="text" size="sm" onClick={() => set('signature', undefined)}>Sign Again</Button></div>
        ) : <SignaturePad label="Signature" onPicture={(x) => set('signature', x)} />}
        {e.signature && <p role="alert" className="text-danger">{v.signature ? e.signature : 'Sign above, then save the signature.'}</p>}
      </div>
    </FormDialog>
  );
}

function DenyDialog({ quote, answer, onClose }: { quote: PublicQuote; answer: Answer; onClose(): void }) {
  const form = useDialogForm({ start: { name: '', reason: '' }, toInput: (v) => ({ ...v, status: 'denied', version: quote.version }), schema: answerQuote, send: answer, onDone: onClose });
  const { values: v, errors: e, set } = form;
  return (
    <FormDialog title="Deny Quote" action="Deny" form={form} onClose={onClose}>
      <Input label="Your Name" required autoComplete="name" maxLength={100} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <TextArea label="Reason" maxLength={1000} value={v.reason} onChange={(x) => set('reason', x)} error={e.reason} />
    </FormDialog>
  );
}

function Paper({ quote: q, answer }: { quote: PublicQuote; answer: Answer }) {
  const { day, dayOf, dateTime } = formatsOf(q.organization);
  const [dialog, setDialog] = useState<'approve' | 'deny' | null>(null);
  const close = () => setDialog(null);
  const approved = q.status === 'approved';
  return (
    <article className={cardClass}>
      {q.status !== 'sent' && (
        <p role="status" className="flex items-center gap-3 rounded bg-canvas p-3">
          {approved ? <CircleCheckBig size={20} className="shrink-0 text-c-green" aria-hidden /> : <CircleX size={20} className="shrink-0 text-danger" aria-hidden />}
          <span>{approved ? 'Approved' : 'Denied'}{q.signedName && ` by ${q.signedName}`}{q.decidedAt && ` on ${dateTime(q.decidedAt)}`}.</span>
        </p>
      )}
      {q.expired && <p role="status" className="rounded bg-canvas p-3 font-medium">This quote is no longer valid. Ask {q.organization.name} for a new one.</p>}
      <header className="flex flex-col gap-1">
        <p className="text-muted">Quote #{q.number}{q.sentAt && `, ${dayOf(q.sentAt)}`}</p>
        <h1 className="text-2xl font-bold wrap-anywhere">{q.title}</h1>
        <p>For {q.customer}</p>
        {q.validUntil && !q.expired && <p className="text-muted">Valid until {day(q.validUntil)}</p>}
      </header>
      <QuoteLines quote={q} money={moneyIn(q.organization.currency)} />
      {q.terms && <section><h2 className="pb-1 font-semibold">Terms</h2><p className="whitespace-pre-line wrap-anywhere">{q.terms}</p></section>}
      {q.status === 'sent' && !q.expired && (
        <div className="flex justify-end gap-2 border-t border-line pt-5">
          <Button variant="outline" onClick={() => setDialog('deny')}>Deny</Button>
          <Button onClick={() => setDialog('approve')}>Approve</Button>
        </div>
      )}
      {dialog === 'approve' && <ApproveDialog quote={q} answer={answer} onClose={close} />}
      {dialog === 'deny' && <DenyDialog quote={q} answer={answer} onClose={close} />}
    </article>
  );
}

/** One quote, for the customer who was sent its link. Nobody signs in here. */
export function SharedQuote() {
  const token = encodeURIComponent(useParams().token!);
  const client = useQueryClient();
  const key = ['shared-quote', token];
  const url = `/public/quotes/${token}`;
  const { data: quote, error, refetch } = useQuery({ queryKey: key, queryFn: () => api<PublicQuote>(url) });
  if (error instanceof ApiError && error.code === 'not_found') {
    return <PublicPage><div className={cardClass}><h1 className="text-xl font-semibold">This quote is not available any more</h1><p>It may have been taken back for changes. Ask whoever sent it for a new link.</p></div></PublicPage>;
  }
  if (!quote) return <PublicPage>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />}</PublicPage>;
  const answer = async (body: object) => {
    try {
      client.setQueryData(key, await api<PublicQuote>(url, { method: 'POST', body }));
    } catch (err) {
      // Someone else may have answered, or it was taken back.
      if (err instanceof ApiError && err.code !== 'offline') void refetch();
      throw err;
    }
  };
  return (
    <PublicPage>
      <header><PublicOwner colour={quote.organization.colour} name={quote.organization.name} logo={quote.organization.hasLogo ? `/api/v1${url}/logo` : null} />{quote.organization.address && <p className="pt-2 whitespace-pre-line text-muted">{quote.organization.address}</p>}</header>
      <Paper quote={quote} answer={answer} />
    </PublicPage>
  );
}
