import { describe, followDate, inPattern, type Recurrence, type RecurrenceKind, RECURRENCE_KINDS, recurrenceRule, ruleFor } from '@shared/recurrence';
import { type ReactNode, useState } from 'react';
import { Button, Input, Select } from '../../ui/controls';
import { Weekdays } from '../../ui/form/Weekdays';

export const RECURRENCE: Record<RecurrenceKind | 'none', string> = {
  none: 'Does not repeat', daily: 'Daily', weekly: 'Weekly', monthly_date: 'Monthly by date', monthly_weekday: 'Monthly by weekday', yearly: 'Yearly',
};
const UNIT: Record<RecurrenceKind, string> = { daily: 'day', weekly: 'week', monthly_date: 'month', monthly_weekday: 'month', yearly: 'year' };
const OPTIONS = (['none', ...RECURRENCE_KINDS] as const).map((value) => ({ value, label: RECURRENCE[value] }));

/** The pattern after its due date changed. */
export const moved = (rule: Recurrence | null, date: string | null) => (rule && date ? followDate(rule, date) : null);

interface Props {
  value: Recurrence | null;
  /** Patterns start from the due date, so there is none without it. */
  dueDate: string | null;
  onChange(rule: Recurrence | null): void;
  errors: Record<string, string>;
  /** Shown beside the menu. */
  children: ReactNode;
}
export function RecurrenceField({ value, dueDate, onChange, errors, children }: Props) {
  const [every, setEvery] = useState(String(value?.every ?? 1));
  const error = errors['recurrence.every'] ?? errors['recurrence.weekdays'] ?? errors.recurrence;
  const choose = (kind: RecurrenceKind | 'none') => {
    if (kind === value?.kind) return;
    setEvery('1');
    onChange(kind === 'none' || !dueDate ? null : ruleFor(kind, dueDate));
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 max-md:grid-cols-1 max-md:gap-4">
        <Select label="Recurrence" value={value?.kind ?? 'none'} onChange={choose} options={OPTIONS} disabled={!dueDate} hint={dueDate ? undefined : 'Choose a due date to make this repeat.'} />
        {children}
      </div>
      {value && (
        <div className="flex flex-col gap-3 rounded bg-canvas p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span aria-hidden>Every</span>
            <div className="w-20">
              <Input hideLabel label="Repeat every" type="number" min={1} max={99} value={every} onChange={(text) => {
                setEvery(text);
                onChange({ ...value, every: Number(text) });
              }} />
            </div>
            <span aria-hidden>{UNIT[value.kind]}{value.every !== 1 && 's'}{value.kind === 'weekly' && ' on'}</span>
            {value.kind === 'weekly' && (
              <Weekdays value={value.weekdays} onChange={(weekdays) => onChange({ ...value, weekdays })} />
            )}
          </div>
          {error ? <p className="text-danger">{error}</p> : recurrenceRule.safeParse(value).success && <p className="text-muted">{describe(value)}. The next one is created when this one is marked Done.</p>}
          {!error && dueDate && recurrenceRule.safeParse(value).success && !inPattern(value, dueDate) && (
            <div className="flex flex-wrap items-center gap-2"><span>This date is outside the pattern, so only this work order is moved.</span>{!(value.kind === 'weekly' && value.weekdays.length > 1) && <Button variant="outline" size="sm" onClick={() => onChange(followDate(value, dueDate))}>Move Later Dates Too</Button>}</div>
          )}
        </div>
      )}
    </div>
  );
}
