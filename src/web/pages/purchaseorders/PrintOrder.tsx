import { ChevronLeft, Printer } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { PurchaseOrder } from '@shared/contracts/purchaseorder';
import { useMe } from '../../api';
import { useFormat } from '../../format';
import { Logo } from '../../shell/Logo';
import { Button } from '../../ui/controls';
import { Loaded } from '../../ui/detail/Detail';
import { isWaiting, OrderIcon, ORDER_STATUS, orderKind } from './common';
import { Items } from './Items';

const Block = ({ label, children }: { label: string; children: ReactNode }) => children ? <div className="min-w-0"><h2 className="pb-1 font-semibold">{label}</h2><p className="whitespace-pre-line wrap-anywhere">{children}</p></div> : null;

function Paper({ order: o }: { order: PurchaseOrder }) {
  const navigate = useNavigate();
  const { organization } = useMe();
  const { day, dayOf } = useFormat();
  // So that a paper that went out too early is recognized as such.
  const warning = isWaiting(o) ? 'Not approved yet' : o.status === 'rejected' || o.status === 'cancelled' ? ORDER_STATUS[o.status].label : null;
  return (
    <main className="mx-auto flex max-w-[800px] flex-col gap-8 p-8 max-md:p-4 print:max-w-none print:p-0">
      <div className="flex justify-between print:hidden">
        <Button variant="text" icon={<ChevronLeft size={17} aria-hidden />} onClick={() => void navigate(`/purchaseorders/${o.id}`)}>Back</Button>
        <Button icon={<Printer size={17} aria-hidden />} onClick={() => window.print()}>Print</Button>
      </div>
      <header className="flex items-start gap-4 max-md:flex-wrap">
        <Logo name={organization.name} src={organization.logoUrl} size={64} />
        <div className="min-w-0 flex-1"><p className="text-base font-semibold">{organization.name}</p><p className="whitespace-pre-line">{organization.address}</p></div>
        <div className="text-right"><h1 className="text-2xl font-bold">Purchase Order #{o.number}</h1><p>{dayOf(o.createdAt)}</p>{warning && <p className="font-semibold text-danger">{warning}</p>}</div>
      </header>
      <p className="text-lg font-semibold wrap-anywhere">{o.title}</p>
      <div className="grid grid-cols-2 gap-6 max-md:grid-cols-1">
        <Block label="Vendor">{o.vendor?.name}</Block>
        <Block label="Due Date">{o.dueDate && day(o.dueDate)}</Block>
        <Block label="Ship To">{o.shipTo}</Block>
        <Block label="Bill To">{o.billTo}</Block>
      </div>
      <Items order={o} plain />
      <Block label="Notes">{o.notes}</Block>
    </main>
  );
}

/** The order as it goes to the vendor, without the rest of the app around it. */
export function PrintOrder() {
  const id = useParams().id!;
  return <Loaded<PurchaseOrder> kind={orderKind} id={id} icon={OrderIcon}>{(order) => <Paper order={order} />}</Loaded>;
}
