import { Plus, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { createQuote, type Quote } from '@shared/contracts/quote';
import type { WorkRequest } from '@shared/contracts/request';
import { amountToCents, centsToAmount } from '@shared/money';
import { LINE_KINDS, type LineKind, quoteTotals } from '@shared/quotes';
import { api, useCan } from '../../api';
import { useMoney } from '../../format';
import { Button, IconButton, Input, Select, TextArea } from '../../ui/controls';
import { useSaved } from '../../ui/detail/record';
import { numberIn } from '../../ui/form/numbers';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList } from '../../ui/listpage/state';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { customerSource, partSource, type PickItem, refItem } from '../../ui/pickers/sources';
import { LINE_KIND, quoteKind } from './common';

/** Choices already made when the form opens. */
export interface QuoteStart {
  request?: WorkRequest;
  customer?: PickItem;
}
interface Row {
  key: string;
  kind: LineKind;
  part: PickItem[];
  description: string;
  quantity: string;
  unit: string;
}
const emptyRow = (): Row => ({ key: crypto.randomUUID(), kind: 'labour', part: [], description: '', quantity: '1', unit: '' });
const startCustomer = (start: QuoteStart) => start.customer ?? (start.request?.customer ? refItem(start.request.customer) : undefined);

const valuesOf = (q?: Quote, start: QuoteStart = {}) => ({
  title: q?.title ?? start.request?.title ?? '',
  customer: q ? [refItem(q.customer)] : [startCustomer(start) ?? []].flat(),
  lines: q ? q.lines.map((l, n): Row => ({ key: String(n), kind: l.kind, part: l.part ? [refItem(l.part)] : [], description: l.description, quantity: String(l.quantity), unit: centsToAmount(l.unitCents) })) : [emptyRow()],
  tax: q?.taxPercent ? String(q.taxPercent) : '',
  validUntil: q?.validUntil ?? '',
  customerOrderNumber: q?.customerOrderNumber ?? '',
  terms: q?.terms ?? '',
  notes: q?.notes ?? '',
});

function Lines({ rows, onChange, errors }: { rows: Row[]; onChange(rows: Row[]): void; errors: Record<string, string> }) {
  const seesParts = useCan('part.view');
  const change = (key: string, part: Partial<Row>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...part } : r)));
  const choose = (r: Row, part: PickItem[]) =>
    // A name that only came from the part before goes with it.
    change(r.key, { part, ...(!r.description || r.description === r.part[0]?.name ? { description: part[0]?.name ?? '' } : {}) });
  return (
    <div className="flex flex-col gap-3">
      <span className="font-semibold">Items <span className="font-normal text-muted">(Required)</span></span>
      {errors.lines && <p role="alert" className="text-danger">{errors.lines}</p>}
      {rows.map((r, n) => {
        const error = (field: string) => errors[`lines.${n}.${field}`];
        return (
          <div key={r.key} role="group" aria-label={`Item ${n + 1}`} className="flex flex-col gap-4 rounded border border-line p-4">
            <div className="flex items-start gap-3 max-md:flex-wrap">
              <div className="w-32 shrink-0 max-md:w-full"><Select label="Type" value={r.kind} options={LINE_KINDS.filter((k) => k !== 'part' || seesParts || r.kind === 'part').map((value) => ({ value, label: LINE_KIND[value] }))} onChange={(kind) => change(r.key, { kind, ...(kind === 'part' ? {} : { part: [] }) })} /></div>
              {r.kind === 'part' && <div className="min-w-0 flex-1 max-md:basis-full"><RecordPicker label="Part" source={partSource} disabled={!seesParts} placeholder="Not from inventory" value={r.part} onChange={(part) => choose(r, part)} error={error('partId')} /></div>}
              <div className="min-w-0 flex-1"><Input label="Description" maxLength={250} value={r.description} onChange={(description) => change(r.key, { description })} error={error('description')} /></div>
              <IconButton label={`Remove item ${n + 1}`} className="mt-7" onClick={() => onChange(rows.filter((x) => x.key !== r.key))}><X size={16} aria-hidden /></IconButton>
            </div>
            <div className="grid grid-cols-2 gap-3 pr-11 max-md:pr-0">
              <Input label={r.kind === 'labour' ? 'Hours' : 'Quantity'} inputMode="decimal" value={r.quantity} onChange={(quantity) => change(r.key, { quantity })} error={error('quantity')} />
              <Input label={r.kind === 'labour' ? 'Price per Hour' : 'Unit Price'} inputMode="decimal" placeholder="0.00" value={r.unit} onChange={(unit) => change(r.key, { unit })} error={error('unitCents')} />
            </div>
          </div>
        );
      })}
      <Button variant="text" size="sm" className="self-start" icon={<Plus size={16} aria-hidden />} onClick={() => onChange([...rows, emptyRow()])}>Add Item</Button>
    </div>
  );
}

export function QuoteForm({ record }: { record?: Quote }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const money = useMoney();
  const start = (useLocation().state ?? {}) as QuoteStart;
  const seesCustomers = useCan('customer.view');
  const request = record ? undefined : start.request;
  const form = useRecordForm({
    start: valuesOf(record, start),
    version: record?.version,
    labels: { title: 'Title', customer: 'Customer', lines: 'Items', tax: 'Tax', validUntil: 'Valid Until', customerOrderNumber: 'Purchase Order Number', terms: 'Terms', notes: 'Notes' },
    inputs: { customer: ['customerId'], tax: ['taxPercent'] },
    toInput: ({ customer, lines, tax, validUntil, ...rest }) => ({
      ...rest,
      customerId: customer[0]?.id ?? '',
      lines: lines.map((l) => ({ kind: l.kind, partId: l.part[0]?.id ?? null, description: l.description, quantity: numberIn(l.quantity), unitCents: amountToCents(l.unit) ?? Number.NaN })),
      taxPercent: tax.trim() ? numberIn(tax) : 0,
      validUntil: validUntil || null,
      ...(request ? { requestId: request.id } : {}),
    }),
    schema: createQuote,
    save: (body) => api<Quote>(record ? `/quotes/${record.id}` : '/quotes', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const q = await api<Quote>(`/quotes/${record!.id}`);
      return { values: valuesOf(q), version: q.version };
    },
    onSaved: useSaved(quoteKind, !record),
  });
  const { values: v, set, errors: e } = form;
  const { totalCents } = quoteTotals({ lines: v.lines.map((l) => ({ quantity: Number(l.quantity), unitCents: amountToCents(l.unit) ?? 0 })), taxPercent: Number(v.tax) });
  return (
    <RecordForm form={form} title={record ? 'Edit Quote' : 'New Quote'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/quotes/${record.id}` : request ? `/requests/${request.id}` : '/quotes'))}>
      {request && <p className="text-muted">For request #{request.number}. It stays pending until a work order is made from the approved quote.</p>}
      <TitleInput label="Title" placeholder="Enter Quote Title" autoFocus={!record} value={v.title} onChange={(x) => set('title', x)} error={e.title} />
      <RecordPicker label="Customer" source={customerSource} required disabled={!seesCustomers} value={v.customer} onChange={(x) => set('customer', x)} error={e.customerId} />
      <Lines rows={v.lines} onChange={(x) => set('lines', x)} errors={e} />
      <div className="flex items-end justify-between gap-6 max-md:flex-wrap max-md:gap-3">
        <div className="w-40"><Input label="Tax (%)" inputMode="decimal" placeholder="0" value={v.tax} onChange={(x) => set('tax', x)} error={e.taxPercent} /></div>
        {Number.isFinite(totalCents) && <p className="flex gap-6 pb-2.5 text-base font-semibold"><span>Total</span><span className="tabular-nums">{money(totalCents)}</span></p>}
      </div>
      <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
        <Input type="date" label="Valid Until" max="9999-12-31" value={v.validUntil} onChange={(x) => set('validUntil', x)} error={e.validUntil} />
        <Input label="Purchase Order Number" hint="The customer’s own, if they gave one." maxLength={100} value={v.customerOrderNumber} onChange={(x) => set('customerOrderNumber', x)} error={e.customerOrderNumber} />
      </div>
      <TextArea label="Terms" placeholder="For example, when it is to be paid" value={v.terms} onChange={(x) => set('terms', x)} error={e.terms} />
      <TextArea label="Notes" placeholder="Not shown to the customer" value={v.notes} onChange={(x) => set('notes', x)} error={e.notes} />
    </RecordForm>
  );
}
