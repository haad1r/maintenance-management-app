import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { Part } from '@shared/contracts/part';
import { type PurchaseOrder, receiveItems } from '@shared/contracts/purchaseorder';
import { amountToCents, centsToAmount } from '@shared/money';
import { minus } from '@shared/stock';
import { api, refresh, useCan } from '../../api';
import { Input } from '../../ui/controls';
import { recordQuery } from '../../ui/detail/record';
import { FormDialog } from '../../ui/form/FormDialog';
import { numberIn } from '../../ui/form/numbers';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { locationSource, type PickItem, refItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { partKind } from '../parts/common';
import { itemName, orderKind } from './common';

/** What came in, all of it unless something else is typed. Parts go into the stock at the chosen place. */
export function ReceiveDialog({ order, onClose }: { order: PurchaseOrder; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const seesMoney = useCan('cost.view');
  const seesParts = useCan('part.view');
  // As they were when the dialog opened: what others receive meanwhile is told by the server.
  const [lines] = useState(() => order.lines.filter((l) => l.received < l.quantity).map((l) => ({ ...l, open: minus(l.quantity, l.received), stocked: !!l.part && !l.part.deleted })));
  const [key] = useState(() => crypto.randomUUID());
  const parts = useQueries({ queries: lines.map((l) => ({ ...recordQuery<Part>(partKind, l.part?.id ?? ''), enabled: l.stocked && seesParts })) });
  /** Until one is chosen, the only place that has the part is taken. */
  const placeOf = (n: number, chosen: PickItem[] | null) => chosen ?? (parts[n]?.data?.stock.length === 1 ? [refItem(parts[n].data.stock[0]!.location)] : []);
  // Only lines that came in are sent, so a problem is reported with its place among those.
  const sent = useRef<string[]>([]);
  const form = useDialogForm({
    start: { rows: lines.map((l) => ({ quantity: String(l.open), location: null as PickItem[] | null, unitCost: centsToAmount(l.unitCostCents) })) },
    toInput: ({ rows }) => {
      const came = lines.map((l, n) => ({ ...l, n, ...rows[n]! })).filter((r) => r.quantity.trim() && Number(r.quantity) !== 0);
      sent.current = came.map((r) => r.id);
      return {
        key,
        lines: came.map((r) => ({
          id: r.id,
          quantity: numberIn(r.quantity),
          locationId: r.stocked ? (placeOf(r.n, r.location)[0]?.id ?? null) : null,
          ...(r.unitCost.trim() && amountToCents(r.unitCost) !== r.unitCostCents ? { unitCostCents: amountToCents(r.unitCost)! } : {}),
        })),
      };
    },
    schema: receiveItems,
    send: async (body) => {
      try {
        client.setQueryData(recordQuery(orderKind, order.id).queryKey, await api<PurchaseOrder>(`/purchaseorders/${order.id}/receive`, { method: 'POST', body }));
        toast('Items received');
      } finally {
        void refresh(client, 'purchaseorder');
        void refresh(client, 'part');
      }
    },
    onDone: onClose,
  });
  const { rows } = form.values;
  const change = (at: number, part: Partial<(typeof rows)[number]>) => form.set('rows', rows.map((r, n) => (n === at ? { ...r, ...part } : r)));
  return (
    <FormDialog title="Receive Items" action="Receive" wide form={form} onClose={onClose} description="Clear what has not come yet.">
      {lines.map((l, n) => {
        const r = rows[n]!;
        const error = (field: string) => (sent.current.includes(l.id) ? form.errors[`lines.${sent.current.indexOf(l.id)}.${field}`] : undefined);
        return (
          <div key={l.id} role="group" aria-label={itemName(l)} className="flex flex-col gap-3 rounded border border-line p-4">
            <p className="font-semibold wrap-anywhere">{itemName(l)}{l.part && l.description && <span className="font-normal text-muted"> {l.description}</span>}</p>
            <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
              <Input label="Received" inputMode="decimal" hint={`${l.open} still to come`} value={r.quantity} onChange={(quantity) => change(n, { quantity })} error={error('quantity')} />
              {seesMoney && <Input label="Unit Cost" inputMode="decimal" placeholder="0.00" value={r.unitCost} onChange={(unitCost) => change(n, { unitCost })} error={error('unitCostCents')} />}
              {l.stocked && <RecordPicker label="Location" source={locationSource} value={placeOf(n, r.location)} onChange={(location) => change(n, { location })} error={error('locationId')} />}
            </div>
          </div>
        );
      })}
      {form.errors.lines && <p role="alert" className="text-danger">{form.errors.lines}</p>}
    </FormDialog>
  );
}
