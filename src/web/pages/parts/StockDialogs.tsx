import { useQueryClient } from '@tanstack/react-query';
import { adjustStock, type Part, restock, transferStock } from '@shared/contracts/part';
import { api, refresh } from '../../api';
import { Input, Select, TextArea } from '../../ui/controls';
import { FormDialog } from '../../ui/form/FormDialog';
import { numberIn } from '../../ui/form/numbers';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { locationSource, type PickItem, refItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';

export type StockAction = 'restock' | 'adjust' | 'transfer';
interface Props {
  part: Part;
  /** The place it was opened from. Without it, the only place is taken. */
  at?: string | undefined;
  onClose(): void;
}

function useSend(part: Part, action: StockAction, message: string) {
  const client = useQueryClient();
  const toast = useToast();
  return async (body: object) => {
    try {
      await api(`/parts/${part.id}/${action}`, { method: 'POST', body });
      toast(message);
    } finally {
      // Also after a refusal, since someone else may have changed what is there.
      void refresh(client, 'part');
    }
  };
}

const placeFor = ({ stock }: Part, at?: string) => stock.find((s) => s.location.id === at) ?? (stock.length === 1 ? stock[0] : undefined);

const TEXT = {
  restock: { title: 'Restock', count: 'Units Added', message: 'Stock added', schema: restock },
  adjust: { title: 'Adjust Stock', count: 'Units Counted', message: 'Stock updated', schema: adjustStock },
};

/** New stock is added to what is there; a count takes its place. */
export function CountDialog({ part, at, action, onClose }: Props & { action: 'restock' | 'adjust' }) {
  const { title, count, message, schema } = TEXT[action];
  const place = placeFor(part, at);
  const form = useDialogForm({
    start: { location: place ? [refItem(place.location)] : ([] as PickItem[]), quantity: '', note: '' },
    toInput: ({ location, quantity, note }) => ({ locationId: location[0]?.id ?? '', quantity: numberIn(quantity), note }),
    schema,
    send: useSend(part, action, message),
    onDone: onClose,
  });
  const { values: v, set, errors: e } = form;
  const there = part.stock.find((s) => s.location.id === v.location[0]?.id);
  return (
    <FormDialog title={title} form={form} onClose={onClose}>
      <RecordPicker label="Location" source={locationSource} value={v.location} onChange={(x) => set('location', x)} error={e.locationId} mustChoose required />
      <Input label={count} inputMode="decimal" required value={v.quantity} onChange={(x) => set('quantity', x)} error={e.quantity} hint={v.location.length > 0 && `${there?.quantity ?? 0} on record`} />
      <TextArea label="Note" rows={2} maxLength={500} value={v.note} onChange={(x) => set('note', x)} error={e.note} />
    </FormDialog>
  );
}

export function TransferDialog({ part, at, onClose }: Props) {
  const places = part.stock.filter((s) => s.quantity > 0);
  const form = useDialogForm({
    start: { from: places.find((s) => s.location.id === at)?.location.id ?? (places.length === 1 ? places[0]!.location.id : ''), to: [] as PickItem[], quantity: '', note: '' },
    toInput: ({ from, to, quantity, note }) => ({ fromId: from, toId: to[0]?.id ?? '', quantity: numberIn(quantity), note }),
    schema: transferStock,
    send: useSend(part, 'transfer', 'Parts moved'),
    onDone: onClose,
  });
  const { values: v, set, errors: e } = form;
  return (
    <FormDialog title="Transfer" form={form} onClose={onClose}>
      <Select label="From" required value={v.from || null} placeholder="Choose a location" options={places.map((s) => ({ value: s.location.id, label: `${s.location.name} (${s.quantity})` }))} onChange={(x) => set('from', x)} error={e.fromId} />
      <RecordPicker label="To" source={locationSource} value={v.to} onChange={(x) => set('to', x)} error={e.toId} mustChoose />
      <Input label="Units Moved" inputMode="decimal" required value={v.quantity} onChange={(x) => set('quantity', x)} error={e.quantity} />
      <TextArea label="Note" rows={2} maxLength={500} value={v.note} onChange={(x) => set('note', x)} error={e.note} />
    </FormDialog>
  );
}
