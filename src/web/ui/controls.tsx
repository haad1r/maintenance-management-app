import { Check, ChevronDown, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { Checkbox as RCheckbox, RadioGroup as RRadio, Select as RSelect, Switch } from 'radix-ui';
import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes, useId, useRef, useState } from 'react';
import { cx } from './cx';

type Variant = 'primary' | 'outline' | 'text' | 'danger' | 'danger-text';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-white hover:bg-primary-dark',
  outline: 'border border-primary bg-white text-primary hover:bg-tint',
  text: 'text-primary hover:bg-tint',
  danger: 'bg-danger text-white hover:opacity-90',
  'danger-text': 'text-danger hover:bg-danger-tint',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'md' | 'sm';
  icon?: ReactNode;
  /** While true, the button looks busy and ignores clicks. */
  pending?: boolean;
}

export function Button({ variant = 'primary', size = 'md', icon, pending = false, className, children, onClick, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-busy={pending || undefined}
      aria-disabled={pending || undefined}
      onClick={(e) => (pending ? e.preventDefault() : onClick?.(e))}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded font-semibold whitespace-nowrap disabled:opacity-50',
        size === 'md' ? 'h-10 px-5 max-md:px-4' : 'h-8 px-3 max-md:h-10',
        VARIANTS[variant],
        pending && 'opacity-70',
        className,
      )}
    >
      {pending ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={cx('inline-flex size-8 shrink-0 items-center justify-center rounded hover:bg-hover', !className?.includes('size-') && 'max-md:size-10', !className?.includes('text-') && 'text-muted', className)}>
      {children}
    </button>
  );
}

const box = 'w-full rounded border border-line bg-white px-3 placeholder:text-faint focus:border-primary focus:outline-none aria-invalid:border-danger disabled:bg-hover';

interface FieldProps {
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  required?: boolean | undefined;
  hideLabel?: boolean;
}

/** Label, message and the ids that tie them to a control. */
export function Field({ label, error, hint, required, hideLabel, id, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'font-semibold'}>
        {label}
        {required && <span className="font-normal text-muted"> (Required)</span>}
      </label>
      {children}
      {hint && !error && <p id={`${id}-note`} className="text-muted">{hint}</p>}
      {error && <p id={`${id}-note`} className="text-danger">{error}</p>}
    </div>
  );
}

const described = (id: string, p: FieldProps) => ({
  id,
  'aria-label': p.label,
  'aria-invalid': p.error ? true : undefined,
  'aria-describedby': p.error || p.hint ? `${id}-note` : undefined,
});

type InputProps = FieldProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'required'> & { value: string; onChange(v: string): void };
export function Input({ label, error, hint, required, hideLabel, value, onChange, className, ...rest }: InputProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const field = { label, error, hint, required, ...(hideLabel ? { hideLabel } : {}) };
  const input = (extra?: string, type = rest.type) => <input {...rest} type={type} {...described(id, field)} value={value} onChange={(e) => onChange(e.target.value)} className={cx(box, 'h-10', extra, className)} />;
  // A password can be shown while it is typed, to check it.
  if (rest.type === 'password') {
    return (
      <Field {...field} id={id}>
        <div className="relative">
          {input('pr-11', shown ? 'text' : 'password')}
          <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} aria-controls={id} onClick={() => setShown(!shown)} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r text-muted hover:text-ink">
            {shown ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
          </button>
        </div>
      </Field>
    );
  }
  return <Field {...field} id={id}>{input()}</Field>;
}

type TextAreaProps = FieldProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value' | 'required'> & { value: string; onChange(v: string): void };
export function TextArea({ label, error, hint, required, hideLabel, value, onChange, className, id: given, ...rest }: TextAreaProps) {
  const made = useId();
  const id = given ?? made;
  const field = { label, error, hint, required, ...(hideLabel ? { hideLabel } : {}) };
  return (
    <Field {...field} id={id}>
      <textarea rows={3} {...rest} {...described(id, field)} value={value} onChange={(e) => onChange(e.target.value)} className={cx(box, 'py-2', className)} />
    </Field>
  );
}

export interface Option<T extends string = string> {
  value: T;
  label: string;
  icon?: ReactNode;
}
type SelectProps<T extends string> = FieldProps & { value: T | null; onChange(v: T): void; options: Option<T>[]; placeholder?: string; disabled?: boolean; className?: string };
export function Select<T extends string>({ value, onChange, options, placeholder, disabled, className, ...field }: SelectProps<T>) {
  const id = useId();
  return (
    <Field {...field} id={id}>
      <RSelect.Root value={value ?? ''} onValueChange={(v) => v && onChange(v as T)} disabled={disabled ?? false}>
        <RSelect.Trigger {...described(id, field)} className={cx(box, 'flex h-10 items-center justify-between gap-2 text-left', className)}>
          <span className="flex min-w-0 items-center gap-2 truncate">
            {options.find((o) => o.value === value)?.icon}
            <RSelect.Value placeholder={<span className="text-faint">{placeholder ?? 'Select…'}</span>} />
          </span>
          <ChevronDown size={16} className="text-muted" aria-hidden />
        </RSelect.Trigger>
        <RSelect.Portal>
          <RSelect.Content position="popper" sideOffset={4} className="z-50 max-h-80 min-w-(--radix-select-trigger-width) overflow-auto rounded border border-line bg-white py-1 shadow-lg max-md:max-w-[calc(100vw-16px)]">
            <RSelect.Viewport>
              {options.map((o) => (
                <RSelect.Item key={o.value} value={o.value} className="flex items-center gap-2 px-3 py-2 outline-none data-highlighted:bg-tint max-md:min-h-11">
                  {o.icon}
                  <RSelect.ItemText>{o.label}</RSelect.ItemText>
                  <RSelect.ItemIndicator className="ml-auto text-primary"><Check size={16} aria-hidden /></RSelect.ItemIndicator>
                </RSelect.Item>
              ))}
            </RSelect.Viewport>
          </RSelect.Content>
        </RSelect.Portal>
      </RSelect.Root>
    </Field>
  );
}

export function Checkbox({ label, checked, onChange, hideLabel, disabled }: { label: string; checked: boolean | 'indeterminate'; onChange(v: boolean): void; hideLabel?: boolean; disabled?: boolean }) {
  const id = useId();
  return (
    <span className={cx('inline-flex items-center gap-2', !hideLabel && 'max-md:min-h-10')}>
      <RCheckbox.Root id={id} checked={checked} disabled={disabled ?? false} onCheckedChange={(v) => onChange(v === true)} aria-label={label}
        className="flex size-[18px] shrink-0 items-center justify-center rounded-sm border border-faint bg-white disabled:opacity-50 max-md:relative max-md:size-[22px] max-md:after:absolute max-md:after:-inset-2.5 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary">
        <RCheckbox.Indicator className="text-white">{checked === 'indeterminate' ? <span className="block h-0.5 w-2.5 bg-white" /> : <Check size={14} strokeWidth={3} aria-hidden />}</RCheckbox.Indicator>
      </RCheckbox.Root>
      {!hideLabel && <label htmlFor={id}>{label}</label>}
    </span>
  );
}

export function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <Switch.Root checked={checked} onCheckedChange={onChange} disabled={disabled ?? false} aria-label={label} className="inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-faint p-0.5 max-md:relative max-md:after:absolute max-md:after:-inset-2.5 data-[state=checked]:bg-primary disabled:opacity-50">
      <Switch.Thumb className="block size-4 rounded-full bg-white transition-transform data-[state=checked]:translate-x-4" />
    </Switch.Root>
  );
}

/** Choices shown side by side, such as priority. */
export function RadioGroup<T extends string>({ label, value, onChange, options, disabled, error, compact = false }: { error?: string | undefined; label: string; value: T; onChange(v: T): void; options: Option<T>[]; disabled?: boolean; /** A small switch, for changing what is shown. */ compact?: boolean }) {
  const choices = (
    <RRadio.Root aria-label={label} aria-invalid={error ? true : undefined} value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled ?? false} className={compact ? 'inline-flex w-fit rounded bg-canvas p-1' : 'flex flex-wrap gap-2'}>
      {options.map((o) => (
        <RRadio.Item key={o.value} value={o.value} className={cx('inline-flex items-center gap-2 rounded font-medium hover:bg-hover', compact ? 'h-6 px-2 text-[13px] max-md:h-9 max-md:px-3' : 'h-9 border border-line bg-white px-4 max-md:h-auto max-md:min-h-10 max-md:py-2 max-md:text-left', 'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-white')}>
          {o.icon}
          {o.label}
        </RRadio.Item>
      ))}
    </RRadio.Root>
  );
  return error ? <>{choices}<p role="alert" className="text-danger">{error}</p></> : choices;
}

/** A calendar date with an optional time. Clearing the date clears the time. */
export function DateTimeField({ label, date, time, onChange, error }: { label: string; date: string | null; time: string | null; onChange(date: string | null, time: string | null): void; error?: string | undefined }) {
  const id = useId();
  // Browsers report no date while one part of it is being retyped, so the time comes back with the date.
  const kept = useRef<string | null>(null);
  return (
    <Field label={label} error={error} id={id}>
      <div className="flex gap-2">
        <input {...described(id, { label, error })} type="date" value={date ?? ''} max="9999-12-31" onChange={(e) => {
          if (e.target.value) return onChange(e.target.value, time ?? kept.current);
          kept.current = time ?? kept.current;
          onChange(null, null);
        }} className={cx(box, 'h-10 flex-1 max-md:min-w-0')} />
        <input type="time" aria-label={`${label} time`} value={time ?? ''} disabled={!date} onChange={(e) => {
          kept.current = null;
          onChange(date, e.target.value || null);
        }} className={cx(box, 'h-10 w-36 max-md:w-32 max-md:shrink-0')} />
      </div>
    </Field>
  );
}
