import type { Trigger } from '@shared/automation';
import { TRIGGER_KINDS } from '@shared/automation';
import type { Automation } from '@shared/contracts/automation';
import { Input, Select } from '../../ui/controls';
import { bigNumberIn } from '../../ui/form/numbers';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, meterSource, metersOn, type PickItem, refItem } from '../../ui/pickers/sources';
import { TriggerIcon, WHEN } from './common';
import { AddButton, errorsOf, type Keyed, keyed, Row, Step } from './Step';

export interface TriggerText {
  /** Only narrows the choice of meters. */
  asset: PickItem[];
  meter: PickItem[];
  when: Trigger['when'];
  value: string;
  upTo: string;
}
const numberText = (n: number | null) => n?.toString() ?? '';
export const newTrigger = (): Keyed<TriggerText> => keyed({ asset: [], meter: [], when: 'above', value: '', upTo: '' });
export function triggerText({ meterId, when, value, upTo }: Trigger, meters: Automation['meters']): Keyed<TriggerText> {
  const meter = meters.find((m) => m.id === meterId);
  return keyed({ asset: meter?.asset ? [refItem(meter.asset)] : [], meter: meter ? [{ ...refItem(meter), detail: meter.unit }] : [], when, value: numberText(value), upTo: numberText(upTo) });
}
const typed = (text: string) => (text.trim() ? bigNumberIn(text) : null);
export const triggerInput = ({ meter, when, value, upTo }: TriggerText) => ({
  meterId: meter[0]?.id ?? '',
  when,
  value: when === 'any' ? null : typed(value),
  upTo: when === 'between' || when === 'outside' ? typed(upTo) : null,
});

export function Triggers({ value, onChange, errors }: { value: Keyed<TriggerText>[]; onChange(v: Keyed<TriggerText>[]): void; errors: Record<string, string> }) {
  return (
    <Step title="Trigger" hint="Any one of these sets it off." error={errors.triggers} add={<AddButton label="Add Trigger" choices={[{ kind: 'meter', label: 'Meter Reading', icon: TriggerIcon }]} onAdd={() => onChange([...value, newTrigger()])} />}>
      {value.map((t, n) => {
        const e = errorsOf(errors, 'triggers', n);
        const set = (patch: Partial<TriggerText>) => onChange(value.map((x) => (x.key === t.key ? { ...x, ...patch } : x)));
        const unit = t.meter[0]?.detail ? ` (${t.meter[0].detail})` : '';
        const two = t.when === 'between' || t.when === 'outside';
        return (
          <Row key={t.key} name={`Trigger ${n + 1}`} title="When: Meter Reading" icon={TriggerIcon} error={e['']} onRemove={() => onChange(value.filter((x) => x.key !== t.key))}>
            <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
              <RecordPicker label="Asset" source={assetSource} placeholder="Any" value={t.asset} onChange={(asset) => set({ asset, ...(asset[0] && asset[0].id !== t.asset[0]?.id ? { meter: [] } : {}) })} />
              <RecordPicker label="Meter" mustChoose source={t.asset[0] ? metersOn(t.asset[0].id) : meterSource} value={t.meter} onChange={(meter) => set({ meter })} error={e.meterId} />
            </div>
            <div className="flex flex-wrap items-start gap-4">
              <div className="w-44 max-md:w-full"><Select label="Reading Is" value={t.when} options={TRIGGER_KINDS.map((k) => ({ value: k, label: WHEN[k] }))} onChange={(when) => set({ when })} /></div>
              {t.when !== 'any' && <div className="w-44 max-md:w-full"><Input label={`${two ? 'From' : 'Limit'}${unit}`} inputMode="decimal" value={t.value} onChange={(x) => set({ value: x })} error={e.value} /></div>}
              {two && <div className="w-44 max-md:w-full"><Input label={`To${unit}`} inputMode="decimal" value={t.upTo} onChange={(x) => set({ upTo: x })} error={e.upTo} /></div>}
            </div>
          </Row>
        );
      })}
    </Step>
  );
}
