import { Plus, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { createPurchaseOrder, type PurchaseOrder } from '@shared/contracts/purchaseorder';
import { amountToCents, centsToAmount } from '@shared/money';
import { orderTotal } from '@shared/purchasing';
import { api, useCan } from '../../api';
import { useMoney } from '../../format';
import { Button, IconButton, Input, TextArea } from '../../ui/controls';
import { useSaved } from '../../ui/detail/record';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList } from '../../ui/listpage/state';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, type PickItem, refItem, vendorSource } from '../../ui/pickers/sources';
import { orderKind } from './common';
import { emptyRow, lineInput, LineFields, lineRows, type Needed, neededRow } from './LineFields';

/** Choices already made when the form opens, handed over by the page that linked to it. */
export interface OrderStart {
  part?: Needed;
  vendor?: PickItem;
}

interface Extra {
  key: string;
  description: string;
  amount: string;
}
const valuesOf = (o?: PurchaseOrder, start?: OrderStart | null) => ({
  title: o?.title ?? '',
  vendor: o ? (o.vendor ? [refItem(o.vendor)] : []) : start?.vendor ? [start.vendor] : [],
  lines: o ? lineRows(o.lines) : [start?.part ? neededRow(start.part) : emptyRow()],
  tax: o?.taxCents ? centsToAmount(o.taxCents) : '',
  extras: (o?.extras ?? []).map((e, n): Extra => ({ key: String(n), description: e.description, amount: centsToAmount(e.amountCents) })),
  dueDate: o?.dueDate ?? '',
  shipTo: o?.shipTo ?? '',
  billTo: o?.billTo ?? '',
  notes: o?.notes ?? '',
  files: o?.files ?? [],
});
const centsIn = (text: string) => amountToCents(text) ?? Number.NaN;

export function OrderForm({ record }: { record?: PurchaseOrder }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const money = useMoney();
  const start = useLocation().state as OrderStart | null;
  const seesMoney = useCan('cost.view');
  const seesVendors = useCan('vendor.view');
  const form = useRecordForm({
    start: valuesOf(record, start),
    version: record?.version,
    labels: { title: 'Title', vendor: 'Vendor', lines: 'Items', tax: 'Tax', extras: 'Other Costs', dueDate: 'Due Date', shipTo: 'Ship To', billTo: 'Bill To', notes: 'Notes', files: 'Files' },
    inputs: { tax: ['taxCents'], vendor: ['vendorId'] },
    toInput: ({ vendor, lines, tax, extras, dueDate, files, ...rest }) => ({
      ...rest,
      ...(seesVendors ? { vendorId: vendor[0]?.id ?? null } : {}),
      lines: lineInput(lines, seesMoney),
      ...(seesMoney ? { taxCents: amountToCents(tax) ?? 0, extras: extras.map((x) => ({ description: x.description, amountCents: centsIn(x.amount) })) } : {}),
      dueDate: dueDate || null,
      files: idsOf(files),
    }),
    schema: createPurchaseOrder,
    save: (body) => api<PurchaseOrder>(record ? `/purchaseorders/${record.id}` : '/purchaseorders', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const o = await api<PurchaseOrder>(`/purchaseorders/${record!.id}`);
      return { values: valuesOf(o), version: o.version };
    },
    onSaved: useSaved(orderKind, !record),
  });
  const { values: v, set, errors: e } = form;
  const { totalCents } = orderTotal({ lines: v.lines.map((l) => ({ quantity: Number(l.quantity), unitCostCents: amountToCents(l.unitCost) })), taxCents: amountToCents(v.tax) ?? 0, extras: v.extras.map((x) => ({ amountCents: amountToCents(x.amount) ?? 0 })) });
  const changeExtra = (key: string, part: Partial<Extra>) => set('extras', (old) => old.map((x) => (x.key === key ? { ...x, ...part } : x)));
  // Once something has come in, only what was not agreed on with the vendor can change.
  const open = !record?.receipts.length;
  return (
    <RecordForm form={form} title={record ? 'Edit Purchase Order' : 'New Purchase Order'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/purchaseorders/${record.id}` : '/purchaseorders'))}>
      <TitleInput label="Title" placeholder="Enter Purchase Order Title" autoFocus={!record} value={v.title} onChange={(x) => set('title', x)} error={e.title} />
      {record && (open ? record.status === 'approved' && <p className="rounded bg-warn-tint px-4 py-3">Changing the vendor, the items or the costs of an approved order asks for approval again.</p> : <p className="rounded bg-canvas px-4 py-3">Items have come in, so the vendor, the items and the costs can no longer be changed.</p>)}
      {open && (
        <>
          {seesVendors && <RecordPicker label="Vendor" source={vendorSource} value={v.vendor} onChange={(x) => set('vendor', x)} error={e.vendorId} />}
          <LineFields rows={v.lines} onChange={(x) => set('lines', x)} errors={e} />
          {seesMoney && (
            <>
              <div className="flex flex-col gap-3">
                <span className="font-semibold">Other Costs</span>
                {v.extras.map((x, n) => (
                  <div key={x.key} role="group" aria-label={`Cost ${n + 1}`} className="flex items-start gap-3">
                    <div className="min-w-0 flex-1"><Input label="Description" maxLength={250} placeholder="For example, delivery" value={x.description} onChange={(description) => changeExtra(x.key, { description })} error={e[`extras.${n}.description`]} /></div>
                    <div className="w-40 shrink-0 max-md:w-28"><Input label="Amount" inputMode="decimal" placeholder="0.00" value={x.amount} onChange={(amount) => changeExtra(x.key, { amount })} error={e[`extras.${n}.amountCents`]} /></div>
                    <IconButton label={`Remove cost ${n + 1}`} className="mt-7" onClick={() => set('extras', (old) => old.filter((y) => y.key !== x.key))}><X size={16} aria-hidden /></IconButton>
                  </div>
                ))}
                <Button variant="text" size="sm" className="self-start" icon={<Plus size={16} aria-hidden />} onClick={() => set('extras', (old) => [...old, { key: crypto.randomUUID(), description: '', amount: '' }])}>Add Cost</Button>
              </div>
              <div className="flex items-end justify-between gap-6 max-md:flex-wrap max-md:gap-3">
                <div className="w-40"><Input label="Tax" inputMode="decimal" placeholder="0.00" value={v.tax} onChange={(x) => set('tax', x)} error={e.taxCents} /></div>
                {Number.isFinite(totalCents) && <p className="flex gap-6 pb-2.5 text-base font-semibold"><span>Total</span><span className="tabular-nums">{money(totalCents)}</span></p>}
              </div>
            </>
          )}
        </>
      )}
      <Input type="date" label="Due Date" max="9999-12-31" value={v.dueDate} onChange={(x) => set('dueDate', x)} error={e.dueDate} />
      <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
        <TextArea label="Ship To" maxLength={500} value={v.shipTo} onChange={(x) => set('shipTo', x)} error={e.shipTo} />
        <TextArea label="Bill To" maxLength={500} value={v.billTo} onChange={(x) => set('billTo', x)} error={e.billTo} />
      </div>
      <TextArea label="Notes" value={v.notes} onChange={(x) => set('notes', x)} error={e.notes} />
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
    </RecordForm>
  );
}
