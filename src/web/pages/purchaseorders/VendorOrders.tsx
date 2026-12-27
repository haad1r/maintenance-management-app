import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import type { PurchaseOrder } from '@shared/contracts/purchaseorder';
import type { Filter, Page } from '@shared/filters';
import { api, useCan } from '../../api';
import { Button } from '../../ui/controls';
import { Section } from '../../ui/detail/Detail';
import { listUrl } from '../../ui/pickers/sources';
import { OrderBadge, useMayOrder, useOrders } from './common';
import type { OrderStart } from './OrderForm';

const SHOWN = 5;

/** The newest orders from one vendor. */
export function VendorOrders({ vendor }: { vendor: { id: string; name: string } }) {
  const navigate = useNavigate();
  const on = useOrders();
  const sees = useCan('purchaseorder.view') && on;
  const mayOrder = useMayOrder();
  const filter: Filter[] = [{ field: 'vendor', op: 'in', values: [vendor.id] }];
  const { data } = useQuery({ queryKey: ['purchaseorders', 'of', vendor.id], queryFn: () => api<Page<PurchaseOrder>>(listUrl('/purchaseorders', { filter, sort: 'number:desc', limit: SHOWN })), enabled: sees });
  if (!sees || !data) return null;
  if (!data.total && !mayOrder) return null;
  const start: OrderStart = { vendor: { id: vendor.id, name: vendor.name } };
  return (
    <Section title="Purchase Orders" side={mayOrder && <Button variant="text" size="sm" onClick={() => void navigate('/purchaseorders/create', { state: start })}>New Purchase Order</Button>}>
      {data.total === 0 && <p className="text-muted">Nothing has been ordered here yet.</p>}
      <ul>
        {data.items.map((o) => (
          <li key={o.id} className="flex items-center gap-3 py-2">
            <Link to={`/purchaseorders/${o.id}`} className="min-w-0 flex-1 truncate text-accent hover:underline">#{o.number} {o.title}</Link>
            <OrderBadge status={o.status} />
          </li>
        ))}
      </ul>
      {data.total > SHOWN && <Link to={listUrl('/purchaseorders', { filter })} className="text-accent hover:underline">See all {data.total}</Link>}
    </Section>
  );
}
