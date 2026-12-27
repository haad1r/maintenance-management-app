import { useQueryClient } from '@tanstack/react-query';
import { PackagePlus, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { Part } from '@shared/contracts/part';
import type { OrderLine } from '@shared/contracts/purchaseorder';
import type { Page } from '@shared/filters';
import { amountToCents, centsToAmount } from '@shared/money';
import { restockQuantity } from '@shared/stock';
import { api, messageOf, useCan } from '../../api';
import { Button, IconButton, Input } from '../../ui/controls';
import { recordQuery } from '../../ui/detail/record';
import { numberIn } from '../../ui/form/numbers';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { listUrl, partSource, type PickItem, refItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { partKind } from '../parts/common';

export interface LineRow {
  key: string;
  /** Of a line that was saved before. */
  id?: string;
  part: PickItem[];
  description: string;
  quantity: string;
  unitCost: string;
}
/** What is known about a part that has to be ordered. */
export type Needed = Pick<Part, 'id' | 'name' | 'stock' | 'unitCostCents'>;

export const emptyRow = (): LineRow => ({ key: crypto.randomUUID(), part: [], description: '', quantity: '', unitCost: '' });
export const neededRow = (p: Needed): LineRow => ({ ...emptyRow(), part: [{ id: p.id, name: p.name }], quantity: String(restockQuantity(p.stock)), unitCost: centsToAmount(p.unitCostCents) });
export const lineRows = (lines: OrderLine[]): LineRow[] =>
  lines.map((l) => ({ key: l.id, id: l.id, part: l.part ? [refItem(l.part)] : [], description: l.description, quantity: String(l.quantity), unitCost: centsToAmount(l.unitCostCents) }));
export const lineInput = (rows: LineRow[], seesMoney: boolean) =>
  rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), partId: r.part[0]?.id ?? null, description: r.description, quantity: numberIn(r.quantity), ...(seesMoney ? { unitCostCents: amountToCents(r.unitCost) } : {}) }));

const isBlank = (r: LineRow) => !r.part.length && !r.description && !r.unitCost;

/** What to order: parts, which go into the stock when they come, and anything else by description. */
export function LineFields({ rows, onChange, errors }: { rows: LineRow[]; onChange(change: (rows: LineRow[]) => LineRow[]): void; errors: Record<string, string> }) {
  const client = useQueryClient();
  const toast = useToast();
  const seesMoney = useCan('cost.view');
  const seesParts = useCan('part.view');
  const [finding, setFinding] = useState(false);
  const change = (key: string, part: Partial<LineRow>) => onChange((old) => old.map((r) => (r.key === key ? { ...r, ...part } : r)));

  const choose = async (key: string, part: PickItem[]) => {
    // The price of one part says nothing about another.
    const was = rows.find((r) => r.key === key)?.part[0];
    change(key, { part, ...(was && was.id !== part[0]?.id ? { unitCost: '' } : {}) });
    if (!part[0] || !seesMoney) return;
    // The usual price, unless one was typed by then. Without it the field simply stays empty.
    const found = await client.fetchQuery(recordQuery<Part>(partKind, part[0].id)).catch(() => null);
    if (found) onChange((old) => old.map((r) => (r.key === key && r.part[0]?.id === part[0]!.id && !r.unitCost ? { ...r, unitCost: centsToAmount(found.unitCostCents) } : r)));
  };
  const addNeeded = async () => {
    setFinding(true);
    try {
      const { items } = await api<Page<Part>>(listUrl('/parts', { filter: [{ field: 'needsRestock', op: 'in', values: ['yes'] }], sort: 'name:asc', limit: 100 }));
      const missing = items.filter((p) => !rows.some((r) => r.part[0]?.id === p.id));
      if (!missing.length) return toast(items.length ? 'Every part that needs restocking is already here.' : 'No parts need restocking.');
      onChange((old) => [...old.filter((r) => !isBlank(r)), ...missing.map(neededRow)]);
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setFinding(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <span className="font-semibold">Items <span className="font-normal text-muted">(Required)</span></span>
      {errors.lines && <p role="alert" className="text-danger">{errors.lines}</p>}
      {rows.map((r, n) => {
        const error = (field: string) => errors[`lines.${n}.${field}`];
        return (
          <div key={r.key} role="group" aria-label={`Item ${n + 1}`} className="flex flex-col gap-4 rounded border border-line p-4">
            <div className="flex items-start gap-3 max-md:flex-wrap">
              {(seesParts || r.part.length > 0) && <div className="min-w-0 flex-1 max-md:basis-full"><RecordPicker label="Part" source={partSource} disabled={!seesParts} placeholder="Not from inventory" value={r.part} onChange={(part) => void choose(r.key, part)} error={error('partId')} /></div>}
              <div className="min-w-0 flex-1"><Input label="Description" maxLength={250} value={r.description} onChange={(description) => change(r.key, { description })} error={error('description')} /></div>
              <IconButton label={`Remove item ${n + 1}`} className="mt-7" onClick={() => onChange((old) => old.filter((x) => x.key !== r.key))}><X size={16} aria-hidden /></IconButton>
            </div>
            <div className="grid grid-cols-2 gap-3 pr-11 max-md:pr-0">
              <Input label="Quantity" inputMode="decimal" value={r.quantity} onChange={(quantity) => change(r.key, { quantity })} error={error('quantity')} />
              {seesMoney && <Input label="Unit Cost" inputMode="decimal" placeholder="0.00" value={r.unitCost} onChange={(unitCost) => change(r.key, { unitCost })} error={error('unitCostCents')} />}
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button variant="text" size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => onChange((old) => [...old, emptyRow()])}>Add Item</Button>
        {seesParts && <Button variant="text" size="sm" pending={finding} icon={<PackagePlus size={16} aria-hidden />} onClick={() => void addNeeded()}>Add Parts to Restock</Button>}
      </div>
    </div>
  );
}
