import { ChevronLeft, Printer } from 'lucide-react';
import { useNavigate, useParams } from 'react-router';
import type { Quote } from '@shared/contracts/quote';
import { useMe } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Logo } from '../../shell/Logo';
import { Button } from '../../ui/controls';
import { Loaded } from '../../ui/detail/Detail';
import { QUOTE_STATUS, QuoteIcon, quoteKind, QuoteLines } from './common';

function Paper({ quote: q }: { quote: Quote }) {
  const navigate = useNavigate();
  const { organization } = useMe();
  const { day, dayOf } = useFormat();
  const money = useMoney();
  return (
    <main className="mx-auto flex max-w-[800px] flex-col gap-8 p-8 max-md:p-4 print:max-w-none print:p-0">
      <div className="flex justify-between print:hidden">
        <Button variant="text" icon={<ChevronLeft size={17} aria-hidden />} onClick={() => void navigate(`/quotes/${q.id}`)}>Back</Button>
        <Button icon={<Printer size={17} aria-hidden />} onClick={() => window.print()}>Print</Button>
      </div>
      <header className="flex items-start gap-4 max-md:flex-wrap">
        <Logo name={organization.name} src={organization.logoUrl} size={64} />
        <div className="min-w-0 flex-1"><p className="text-base font-semibold">{organization.name}</p><p className="whitespace-pre-line">{organization.address}</p></div>
        {/* So that a printed draft is recognized as one. */}
        <div className="text-right"><h1 className="text-2xl font-bold">Quote #{q.number}</h1><p>{dayOf(q.sentAt ?? q.createdAt)}</p>{q.status !== 'sent' && <p className="font-semibold">{QUOTE_STATUS[q.status].label}</p>}</div>
      </header>
      <p className="text-lg font-semibold wrap-anywhere">{q.title}</p>
      <dl className="grid grid-cols-3 gap-6 max-md:grid-cols-1 max-md:gap-3">
        <div><dt className="pb-1 font-semibold">Customer</dt><dd>{q.customer.name}</dd></div>
        {q.validUntil && <div><dt className="pb-1 font-semibold">Valid Until</dt><dd>{day(q.validUntil)}</dd></div>}
        {q.customerOrderNumber && <div><dt className="pb-1 font-semibold">Purchase Order Number</dt><dd>{q.customerOrderNumber}</dd></div>}
      </dl>
      <QuoteLines quote={q} money={money} />
      {q.terms && <div><h2 className="pb-1 font-semibold">Terms</h2><p className="whitespace-pre-line wrap-anywhere">{q.terms}</p></div>}
      <div className="grid grid-cols-2 gap-x-10 gap-y-1 pt-8">
        <div className="flex min-h-10 flex-col justify-end border-b border-ink pb-1">{q.signature && <img src={q.signature.url} alt={`Signature of ${q.signedName ?? 'the customer'}`} className="max-h-20 self-start" />}</div>
        <div className="flex min-h-10 flex-col justify-end border-b border-ink pb-1">{q.signedName && q.decidedAt && `${q.signedName}, ${dayOf(q.decidedAt)}`}</div>
        <p className="text-muted">Signature</p>
        <p className="text-muted">Name and date</p>
      </div>
    </main>
  );
}

/** The quote on paper, without the rest of the app around it. */
export function PrintQuote() {
  const id = useParams().id!;
  return <Loaded<Quote> kind={quoteKind} id={id} icon={QuoteIcon}>{(quote) => <Paper quote={quote} />}</Loaded>;
}
