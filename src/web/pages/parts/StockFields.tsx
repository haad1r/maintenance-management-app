import { MapPinPlus, X } from 'lucide-react';
import type { PartStock } from '@shared/contracts/part';
import { Button, IconButton, Input } from '../../ui/controls';
import { SuggestInput } from '../../ui/form/fields';
import { numberIn, numberOrNull, units } from '../../ui/form/numbers';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { locationSource, type PickItem, refItem } from '../../ui/pickers/sources';

export interface StockRow {
  key: string;
  location: PickItem[];
  area: string;
  minimum: string;
  maximum: string;
  /** Typed for a place that is new to this part. */
  quantity: string;
  /** How many are there already, for a place it had. */
  had: number | null;
}

const text = (n: number | null) => n?.toString() ?? '';
export const stockRows = (stock: PartStock[]): StockRow[] =>
  stock.map((s) => ({ key: s.location.id, location: [refItem(s.location)], area: s.area, minimum: text(s.minimum), maximum: text(s.maximum), quantity: '', had: s.quantity }));

export const stockInput = (rows: StockRow[]) =>
  rows.map((r) => ({
    locationId: r.location[0]?.id ?? '',
    area: r.area,
    minimum: numberOrNull(r.minimum),
    maximum: numberOrNull(r.maximum),
    // What is already somewhere only changes through a count, new stock or a transfer.
    ...(r.had === null ? { quantity: r.quantity.trim() ? numberIn(r.quantity) : 0 } : {}),
  }));

/** Where a part is kept, one box for each place. */
export function StockFields({ rows, onChange, errors }: { rows: StockRow[]; onChange(rows: StockRow[]): void; errors: Record<string, string> }) {
  const change = (at: number, part: Partial<StockRow>) => onChange(rows.map((r, n) => (n === at ? { ...r, ...part } : r)));
  return (
    <div className="flex flex-col gap-3">
      <span className="font-semibold">Stock by Location</span>
      {errors.stock && <p role="alert" className="text-danger">{errors.stock}</p>}
      {rows.map((r, n) => (
        <div key={r.key} role="group" aria-label={`Location ${n + 1}`} className="flex flex-col gap-4 rounded border border-line p-4">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1"><RecordPicker label="Location" source={locationSource} value={r.location} disabled={r.had !== null} onChange={(location) => change(n, { location })} error={errors[`stock.${n}.locationId`]} /></div>
            {!r.had && <IconButton label={`Remove location ${n + 1}`} className="mt-7" onClick={() => onChange(rows.filter((x) => x !== r))}><X size={16} aria-hidden /></IconButton>}
          </div>
          <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
            <div><SuggestInput kind="part_areas" label="Area" value={r.area} onChange={(area) => change(n, { area })} error={errors[`stock.${n}.area`]} /></div>
            {r.had === null
              ? <Input label="Units in Stock" inputMode="decimal" placeholder="0" value={r.quantity} onChange={(quantity) => change(n, { quantity })} error={errors[`stock.${n}.quantity`]} />
              : <div className="flex flex-col gap-1.5"><span className="font-semibold">In Stock</span><span className="flex h-10 items-center">{units(r.had)}</span></div>}
            <Input label="Minimum" inputMode="decimal" value={r.minimum} onChange={(minimum) => change(n, { minimum })} error={errors[`stock.${n}.minimum`]} />
            <Input label="Maximum" inputMode="decimal" value={r.maximum} onChange={(maximum) => change(n, { maximum })} error={errors[`stock.${n}.maximum`]} />
          </div>
        </div>
      ))}
      <Button variant="text" size="sm" className="self-start" icon={<MapPinPlus size={16} aria-hidden />} onClick={() => onChange([...rows, { key: crypto.randomUUID(), location: [], area: '', minimum: '', maximum: '', quantity: '', had: null }])}>Add Location</Button>
    </div>
  );
}
