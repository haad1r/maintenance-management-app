import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { reportRange } from '@shared/contracts/report';
import { RANGE_PRESETS, type Range, type RangePreset, resolveRange } from '@shared/reports';
import { useFormat } from '../../format';
import { Button } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { Popover } from '../../ui/overlays';

const chip = 'inline-flex h-8 items-center gap-2.5 rounded border border-line bg-white px-2.5 whitespace-nowrap hover:bg-hover';

/** The days a report covers, typed in or by name. */
export function RangePicker({ value, onChange }: { value: Range; onChange(r: Range): void }) {
  const { day, today } = useFormat();
  const dates = resolveRange(value, today());
  const [open, setOpen] = useState<'dates' | 'names' | null>(null);
  const [typed, setTyped] = useState(dates);
  const checked = reportRange.safeParse(typed);
  const name = 'preset' in value ? value.preset : null;
  return (
    <span className="flex gap-3 max-md:flex-wrap">
      <Popover label="Date range" open={open === 'dates'} onOpenChange={(o) => (setTyped(dates), setOpen(o ? 'dates' : null))} trigger={
        <button type="button" className={chip} aria-label={`Date range: ${day(dates.from)} - ${day(dates.to)}`}>
          <CalendarDays size={15} className="text-primary" aria-hidden />{day(dates.from)} - {day(dates.to)}
        </button>
      }>
        <form className="flex flex-col gap-3 p-4" onSubmit={(e) => {
          e.preventDefault();
          if (!checked.success) return;
          onChange(checked.data);
          setOpen(null);
        }}>
          {(['from', 'to'] as const).map((side) => (
            <label key={side} className="flex items-center justify-between gap-3">
              {side === 'from' ? 'From' : 'To'}
              <input type="date" max="9999-12-31" value={typed[side]} onChange={(e) => setTyped({ ...typed, [side]: e.target.value })} className="h-9 rounded border border-line px-2" />
            </label>
          ))}
          {typed.from && typed.to && !checked.success && <p role="alert" className="text-danger">{typed.from > typed.to ? 'The last day cannot be before the first.' : 'Choose up to ten years.'}</p>}
          <Button type="submit" size="sm" disabled={!checked.success}>Show</Button>
        </form>
      </Popover>
      <Popover label="Date Presets" className="w-52" open={open === 'names'} onOpenChange={(o) => setOpen(o ? 'names' : null)} trigger={
        <button type="button" className={cx(chip, 'print:hidden')}>{name ? RANGE_PRESETS[name] : 'Date Presets'}</button>
      }>
        <div className="flex flex-col overflow-y-auto p-2">
          {(Object.keys(RANGE_PRESETS) as RangePreset[]).map((p) => (
            <button key={p} type="button" aria-pressed={p === name} onClick={() => (onChange({ preset: p }), setOpen(null))} className={cx('rounded px-3 py-2 text-left hover:bg-hover', p === name && 'font-semibold text-primary')}>{RANGE_PRESETS[p]}</button>
          ))}
        </div>
      </Popover>
    </span>
  );
}
