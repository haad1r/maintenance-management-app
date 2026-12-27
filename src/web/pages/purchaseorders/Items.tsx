import type { PurchaseOrder } from '@shared/contracts/purchaseorder';
import { useMoney } from '../../format';
import { refLinks } from '../../ui/detail/Detail';

/** What was ordered and what it comes to. Without permission there are quantities only. */
export function Items({ order: o, plain = false }: { order: PurchaseOrder; /** On paper: no links, and nothing about what came in. */ plain?: boolean }) {
  const money = useMoney();
  const seesMoney = o.totalCents !== null;
  const head = 'px-4 py-2.5 font-medium text-muted';
  const price = (cents: number | null) => (cents === null ? '—' : money(cents));
  const sum = (label: string, cents: number | null, bold = false) => cents !== null && (
    <div key={label} className={bold ? 'flex justify-between gap-8 pt-2 text-base font-semibold' : 'flex justify-between gap-8'}><dt className="wrap-anywhere">{label}</dt><dd className="tabular-nums">{money(cents)}</dd></div>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto rounded border border-line">
        <table className="w-full text-left max-md:min-w-[520px]">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={head}>Item</th>
              <th scope="col" className={`${head} text-right`}>Quantity</th>
              {!plain && <th scope="col" className={`${head} text-right`}>Received</th>}
              {seesMoney && <><th scope="col" className={`${head} text-right`}>Unit Cost</th><th scope="col" className={`${head} text-right`}>Cost</th></>}
            </tr>
          </thead>
          <tbody>
            {o.lines.map((l) => (
              <tr key={l.id} className="h-12 border-b border-line last:border-b-0">
                <td className="px-4 py-2 wrap-anywhere">
                  {l.part ? (plain ? <span>{l.part.name}</span> : refLinks('/parts', [l.part])) : l.description}
                  {l.part && l.description && <span className="block text-[13px] text-muted">{l.description}</span>}
                </td>
                <td className="px-4 text-right tabular-nums">{l.quantity}</td>
                {!plain && <td className="px-4 text-right whitespace-nowrap tabular-nums">{l.received > 0 ? `${l.received} of ${l.quantity}` : '—'}</td>}
                {seesMoney && <><td className="px-4 text-right tabular-nums">{price(l.unitCostCents)}</td><td className="px-4 text-right tabular-nums">{price(l.costCents)}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {seesMoney && (
        <dl className="ml-auto flex w-80 max-w-full flex-col gap-1 pr-4">
          {o.extras.map((x, n) => <div key={n} className="flex justify-between gap-8"><dt className="wrap-anywhere">{x.description}</dt><dd className="tabular-nums">{price(x.amountCents)}</dd></div>)}
          {!!o.taxCents && sum('Tax', o.taxCents)}
          {sum('Total', o.totalCents, true)}
          {!o.priced && <p className="text-[13px] text-muted">Some items have no price yet.</p>}
        </dl>
      )}
      {!seesMoney && !plain && o.extras.length > 0 && <p className="text-muted">Also: {o.extras.map((x) => x.description).join(', ')}</p>}
    </div>
  );
}
