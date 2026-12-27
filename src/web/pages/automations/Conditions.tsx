import type { Condition } from '@shared/automation';
import { ASSET_STATUSES } from '@shared/contracts/asset';
import { Checkbox, Input } from '../../ui/controls';
import { Weekdays } from '../../ui/form/Weekdays';
import { ASSET_STATUS } from '../assets/status';
import { CONDITION } from './common';
import { AddButton, errorsOf, type Keyed, keyed, Row, Step } from './Step';

const START: Record<Condition['kind'], Condition> = {
  asset_status: { kind: 'asset_status', is: [] },
  hours: { kind: 'hours', weekdays: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' },
};
const KINDS = Object.keys(START) as Condition['kind'][];

interface Props {
  value: Keyed<Condition>[];
  onChange(v: Keyed<Condition>[]): void;
  wait: string;
  onWait(v: string): void;
  errors: Record<string, string>;
}
export function Conditions({ value, onChange, wait, onWait, errors }: Props) {
  return (
    <Step title="Conditions" hint="All of these must hold. Without any, it always goes on." error={errors.conditions} add={<AddButton label="Add Condition" choices={KINDS.map((kind) => ({ kind, ...CONDITION[kind] }))} onAdd={(kind) => onChange([...value, keyed(START[kind])])} />}>
      {value.map((c, n) => {
        const e = errorsOf(errors, 'conditions', n);
        const set = (next: Condition) => onChange(value.map((x) => (x.key === c.key ? { ...next, key: c.key } : x)));
        return (
          <Row key={c.key} name={`Condition ${n + 1}`} title={CONDITION[c.kind].label} icon={CONDITION[c.kind].icon} error={e['']} onRemove={() => onChange(value.filter((x) => x.key !== c.key))}>
            {c.kind === 'asset_status' ? (
              <div className="flex flex-col gap-2">
                <p>The asset of the meter is one of these:</p>
                <div className="flex flex-wrap gap-5">{ASSET_STATUSES.map((s) => <Checkbox key={s} label={ASSET_STATUS[s]} checked={c.is.includes(s)} onChange={(on) => set({ ...c, is: ASSET_STATUSES.filter((x) => (x === s ? on : c.is.includes(x))) })} />)}</div>
                {e.is && <p role="alert" tabIndex={-1} className="text-danger">{e.is}</p>}
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-2"><Weekdays value={c.weekdays} onChange={(weekdays) => set({ ...c, weekdays })} />{e.weekdays && <p role="alert" tabIndex={-1} className="text-danger">{e.weekdays}</p>}</div>
                <div className="flex gap-4">
                  <div className="w-40 max-md:min-w-0 max-md:flex-1"><Input label="From" type="time" value={c.from} onChange={(from) => set({ ...c, from })} error={e.from} /></div>
                  <div className="w-40 max-md:min-w-0 max-md:flex-1"><Input label="To" type="time" value={c.to} onChange={(to) => set({ ...c, to })} error={e.to} /></div>
                </div>
                {c.to < c.from && <p className="text-muted">This runs over midnight, into the day after each chosen one.</p>}
              </>
            )}
          </Row>
        );
      })}
      <div className="max-w-80"><Input label="Wait Before Running Again (hours)" inputMode="numeric" placeholder="No wait" value={wait} onChange={onWait} error={errors.throttleHours} /></div>
    </Step>
  );
}
