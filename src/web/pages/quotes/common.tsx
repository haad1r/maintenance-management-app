import { CircleCheckBig, CircleX, FilePen, type LucideIcon, Send, Signature } from 'lucide-react';
import type { PublicQuote, Quote } from '@shared/contracts/quote';
import type { LineKind, QuoteStatus } from '@shared/quotes';
import type { Kind } from '../../ui/detail/record';
import { Badge } from '../../ui/display';

export const quoteKind: Kind = { entity: 'quote', name: 'Quote', path: '/quotes', resource: 'quotes' };
export const QuoteIcon = Signature;

export const QUOTE_STATUS: Record<QuoteStatus, { label: string; icon: LucideIcon; text: string }> = {
  draft: { label: 'Draft', icon: FilePen, text: 'text-muted' },
  sent: { label: 'Sent', icon: Send, text: 'text-primary' },
  approved: { label: 'Approved', icon: CircleCheckBig, text: 'text-c-green' },
  denied: { label: 'Denied', icon: CircleX, text: 'text-danger' },
};
export function QuoteBadge({ status }: { status: QuoteStatus }) {
  const { label, icon: Icon, text } = QUOTE_STATUS[status];
  return <Badge icon={<Icon size={14} className={text} aria-hidden />}>{label}</Badge>;
}

export const LINE_KIND: Record<LineKind, string> = { labour: 'Labor', part: 'Part', other: 'Other' };

/** What is offered and what it comes to, the same for both sides. */
export function QuoteLines({ quote: q, money }: { quote: Quote | PublicQuote; money(cents: number): string }) {
  const head = 'px-4 py-2.5 font-medium text-muted';
  const sum = (label: string, cents: number) => <div className="flex justify-between gap-8"><dt>{label}</dt><dd className="tabular-nums">{money(cents)}</dd></div>;
  return (
    <div className="flex flex-col gap-4">
      {/* Can be reached with the keyboard where it has to scroll, such as on a phone. */}
      <div className="overflow-x-auto rounded border border-line" tabIndex={0} role="region" aria-label="Items">
        <table className="w-full min-w-[440px] text-left">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={head}>Item</th>
              <th scope="col" className={`${head} text-right`}>Quantity</th>
              <th scope="col" className={`${head} text-right`}>Unit Price</th>
              <th scope="col" className={`${head} text-right`}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {q.lines.map((l, n) => (
              <tr key={n} className="h-12 border-b border-line last:border-b-0">
                <td className="px-4 py-2 wrap-anywhere">{l.description}<span className="block text-[13px] text-muted">{LINE_KIND[l.kind]}</span></td>
                <td className="px-4 text-right tabular-nums">{l.quantity}{l.kind === 'labour' && ' h'}</td>
                <td className="px-4 text-right tabular-nums">{money(l.unitCents)}</td>
                <td className="px-4 text-right tabular-nums">{money(l.totalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto flex w-72 max-w-full flex-col gap-1 pr-4">
        {q.taxPercent > 0 && sum('Subtotal', q.subtotalCents)}
        {q.taxPercent > 0 && sum(`Tax (${q.taxPercent}%)`, q.taxCents)}
        <div className="flex justify-between gap-8 pt-1 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(q.totalCents)}</dd></div>
      </dl>
    </div>
  );
}
