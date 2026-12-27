import { useId } from 'react';
import { cx } from '../cx';

/** The large underlined field that names a record. */
export function TitleInput({ label, value, onChange, placeholder, error, autoFocus = false }: { label: string; value: string; onChange(v: string): void; placeholder: string; error?: string | undefined; autoFocus?: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold">{label} <span className="font-normal text-muted">(Required)</span></label>
      <input
        id={id}
        aria-label={label}
        value={value}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-note` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cx('w-full border-b pb-2 text-2xl font-semibold tracking-tight outline-none placeholder:text-faint/60 focus:border-b-2 focus:border-tint-line focus:pb-[7px]', error ? 'border-danger' : 'border-ink')}
      />
      {error && <p id={`${id}-note`} className="text-danger">{error}</p>}
    </div>
  );
}
