import { PERIOD_UNITS, type Period, type PeriodUnit } from '@shared/meters';
import { Input, Select } from '../../ui/controls';
import { numberIn } from '../../ui/form/numbers';

/** What is typed for "every two weeks". */
export interface PeriodText {
  every: string;
  unit: PeriodUnit | 'none';
}
export const periodText = (p: Period | null): PeriodText => ({ every: String(p?.every ?? 1), unit: p?.unit ?? 'none' });
export const periodInput = ({ every, unit }: PeriodText) => (unit === 'none' ? null : { every: numberIn(every), unit });

const LABEL: Record<PeriodUnit, string> = { day: 'Days', week: 'Weeks', month: 'Months', year: 'Years' };

export function PeriodField({ value, onChange, error, none = 'None' }: { value: PeriodText; onChange(v: PeriodText): void; error?: string | undefined; /** What having none is called. Null where there must be one. */ none?: string | null }) {
  return (
    <div className="flex items-start gap-4">
      <div className="w-28 max-md:min-w-0"><Input label="Every" inputMode="numeric" disabled={value.unit === 'none'} value={value.unit === 'none' ? '' : value.every} onChange={(every) => onChange({ ...value, every })} error={error} /></div>
      <div className="w-44 max-md:min-w-0"><Select<PeriodText['unit']> label="Period" value={value.unit} options={[...(none === null ? [] : [{ value: 'none' as const, label: none }]), ...PERIOD_UNITS.map((u) => ({ value: u, label: LABEL[u] }))]} onChange={(unit) => onChange({ ...value, unit })} /></div>
    </div>
  );
}
