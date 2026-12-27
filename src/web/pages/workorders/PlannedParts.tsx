import { PackagePlus, X } from 'lucide-react';
import type { PlannedPart } from '@shared/contracts/part';
import { Button, IconButton, Input } from '../../ui/controls';
import { numberIn } from '../../ui/form/numbers';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { locationSource, partSource, type PickItem, refItem } from '../../ui/pickers/sources';

export interface PlannedRow {
  key: string;
  part: PickItem[];
  location: PickItem[];
  quantity: string;
}

export const plannedRow = (part: PickItem[] = []): PlannedRow => ({ key: crypto.randomUUID(), part, location: [], quantity: '1' });
export const plannedRows = (list: PlannedPart[]): PlannedRow[] => list.map((p) => ({ key: p.part.id, part: [refItem(p.part)], location: p.location ? [refItem(p.location)] : [], quantity: String(p.quantity) }));
export const plannedInput = (rows: PlannedRow[]) => rows.map((r) => ({ partId: r.part[0]?.id ?? '', locationId: r.location[0]?.id ?? null, quantity: numberIn(r.quantity) }));

/** The parts that work is expected to need. Nothing leaves the stock until they are used. */
export function PlannedFields({ rows, onChange, errors, mustAdd }: { rows: PlannedRow[]; onChange(rows: PlannedRow[]): void; errors: Record<string, string>; mustAdd: boolean }) {
  const change = (at: number, part: Partial<PlannedRow>) => onChange(rows.map((r, n) => (n === at ? { ...r, ...part } : r)));
  return (
    <div className="flex flex-col gap-3">
      <span className="font-semibold">Parts{mustAdd && <span className="font-normal text-muted"> (Required)</span>}</span>
      {errors.parts && <p role="alert" className="text-danger">{errors.parts}</p>}
      {rows.map((r, n) => (
        <div key={r.key} role="group" aria-label={`Part ${n + 1}`} className="flex items-start gap-3 max-md:flex-wrap">
          <div className="min-w-0 flex-2 max-md:basis-full"><RecordPicker label="Part" source={partSource} required value={r.part} onChange={(part) => change(n, { part })} error={errors[`parts.${n}.partId`]} /></div>
          <div className="w-24 shrink-0"><Input label="Quantity" inputMode="decimal" value={r.quantity} onChange={(quantity) => change(n, { quantity })} error={errors[`parts.${n}.quantity`]} /></div>
          <div className="min-w-0 flex-2"><RecordPicker label="Location" source={locationSource} placeholder="Anywhere" value={r.location} onChange={(location) => change(n, { location })} error={errors[`parts.${n}.locationId`]} /></div>
          <IconButton label={`Remove part ${n + 1}`} className="mt-7" onClick={() => onChange(rows.filter((x) => x !== r))}><X size={16} aria-hidden /></IconButton>
        </div>
      ))}
      <Button variant="text" size="sm" className="self-start" icon={<PackagePlus size={16} aria-hidden />} onClick={() => onChange([...rows, plannedRow()])}>Add Part</Button>
    </div>
  );
}
