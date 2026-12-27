import { WEEKDAYS } from '@shared/recurrence';
import { cx } from '../cx';

/** Days of the week, counted from Sunday (0). */
export const Weekdays = ({ value, onChange }: { value: number[]; onChange(days: number[]): void }) => (
  <span role="group" aria-label="Days" className="flex gap-1 max-md:flex-wrap">
    {WEEKDAYS.map((name, d) => {
      const on = value.includes(d);
      const next = on ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b);
      return (
        <button key={name} type="button" role="checkbox" aria-checked={on} aria-label={name} title={name} onClick={() => onChange(next)}
          className={cx('size-8 rounded-full max-md:size-10 border font-medium', on ? 'border-primary bg-primary text-white' : 'border-line bg-white hover:bg-hover')}>{name[0]}</button>
      );
    })}
  </span>
);
