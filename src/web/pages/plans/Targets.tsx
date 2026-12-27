import type { Plan } from '@shared/contracts/plan';
import { Input } from '../../ui/controls';
import { bigNumberIn } from '../../ui/form/numbers';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, locationSource, meterSource, type PickItem, refItem } from '../../ui/pickers/sources';
import { AddButton, errorsOf, Row, Step } from '../automations/Step';
import { PLACE } from './common';

export interface TargetText {
  id: string;
  kind: 'asset' | 'location';
  place: PickItem[];
  meter: PickItem[];
  startReading: string;
}
export const newTarget = (kind: TargetText['kind']): TargetText => ({ id: crypto.randomUUID(), kind, place: [], meter: [], startReading: '' });
export const targetText = (t: Plan['targets'][number]): TargetText => ({
  id: t.id,
  kind: t.location ? 'location' : 'asset',
  place: [t.asset ?? t.location].flatMap((p) => (p ? [refItem(p)] : [])),
  meter: t.meter ? [{ ...refItem(t.meter), detail: t.meter.unit }] : [],
  startReading: t.startReading === null ? '' : String(t.startReading),
});
export const targetInput = ({ id, kind, place, meter, startReading }: TargetText) => ({
  id,
  assetId: kind === 'asset' ? (place[0]?.id ?? null) : null,
  locationId: kind === 'location' ? (place[0]?.id ?? null) : null,
  meterId: meter[0]?.id ?? null,
  startReading: meter.length && startReading.trim() ? bigNumberIn(startReading) : null,
});

/** `byUsage` when some of the work goes by usage, which needs a meter. */
export function Targets({ value, onChange, byUsage, errors }: { value: TargetText[]; onChange(v: TargetText[]): void; byUsage: boolean; errors: Record<string, string> }) {
  return (
    <Step title="What to Maintain" hint="Each asset and location gets work orders of its own." error={errors.targets} add={<span className="flex flex-wrap">{(['asset', 'location'] as const).map((kind) => <AddButton key={kind} label={`Add ${PLACE[kind].label}`} choices={[{ kind, ...PLACE[kind] }]} onAdd={() => onChange([...value, newTarget(kind)])} />)}</span>}>
      {value.map((t, n) => {
        const e = errorsOf(errors, 'targets', n);
        const { label, icon } = PLACE[t.kind];
        const set = (part: Partial<TargetText>) => onChange(value.map((x) => (x.id === t.id ? { ...x, ...part } : x)));
        return (
          <Row key={t.id} name={`${label} ${n + 1}`} title={label} icon={icon} error={e['']} onRemove={() => onChange(value.filter((x) => x.id !== t.id))}>
            <RecordPicker label={label} mustChoose source={t.kind === 'asset' ? assetSource : locationSource} value={t.place} onChange={(place) => set({ place })} error={e.assetId ?? e.locationId} />
            {(byUsage || t.meter.length > 0) && <RecordPicker label="Meter" mustChoose={byUsage} source={meterSource} value={t.meter} onChange={(meter) => set({ meter })} error={e.meterId} />}
            {byUsage && t.meter[0] && <Input label={`Count From (${t.meter[0].detail})`} inputMode="decimal" placeholder="The last reading" hint="The reading when this was last done, or 0 for something new." value={t.startReading} onChange={(startReading) => set({ startReading })} error={e.startReading} />}
          </Row>
        );
      })}
    </Step>
  );
}
