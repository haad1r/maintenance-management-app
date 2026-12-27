import { addOtherCost, changeOtherCost, type OtherCost } from '@shared/contracts/cost';
import { amountToCents, centsToAmount } from '@shared/money';
import { useCan } from '../../api';
import { Input } from '../../ui/controls';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { refItem, vendorSource } from '../../ui/pickers/sources';
import { type EntryDialogProps, useEntry } from './entries';

/** Anything that is neither time nor a part, such as hiring a crane. */
export function CostDialog({ workorderId, entry, onClose }: EntryDialogProps<OtherCost>) {
  const seesVendors = useCan('vendor.view');
  const { send, removal } = useEntry(workorderId, 'other', entry?.id, onClose);
  const form = useDialogForm({
    start: { description: entry?.description ?? '', amount: centsToAmount(entry?.amountCents ?? null), vendor: entry?.vendor ? [refItem(entry.vendor)] : [] },
    toInput: (v) => ({ description: v.description, amountCents: amountToCents(v.amount) ?? Number.NaN, vendorId: v.vendor[0]?.id ?? null }),
    schema: entry ? changeOtherCost : addOtherCost,
    send: (body: object) => send(body, entry ? 'Cost updated' : 'Cost added'),
    onDone: onClose,
  });
  const { values: v, set, errors: e } = form;
  return (
    <FormDialog title={entry ? 'Edit Other Cost' : 'Add Other Cost'} form={form} onClose={onClose} remove={entry && { label: 'Remove', ...removal('Cost removed') }}>
      <Input label="Description" required maxLength={250} placeholder="For example, crane hire" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <Input label="Amount" required inputMode="decimal" placeholder="0.00" value={v.amount} onChange={(x) => set('amount', x)} error={e.amountCents} />
      {seesVendors && <RecordPicker label="Vendor" source={vendorSource} value={v.vendor} onChange={(x) => set('vendor', x)} error={e.vendorId} />}
    </FormDialog>
  );
}
