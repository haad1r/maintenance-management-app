import { ChevronDown, Search, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Field, IconButton } from '../controls';
import { cx } from '../cx';
import { Popover } from '../overlays';
import { ItemMark, PickList } from './PickList';
import type { PickItem, PickSource } from './sources';

interface Props {
  label: string;
  source: PickSource;
  value: PickItem[];
  onChange(value: PickItem[]): void;
  multiple?: boolean;
  error?: string | undefined;
  placeholder?: string;
  disabled?: boolean;
  hideLabel?: boolean;
  /** The choice can be changed but not cleared. */
  required?: boolean;
  /** Says that something has to be chosen. */
  mustChoose?: boolean;
}

/** Chooses records, people or teams. What was already chosen stays visible even once it is no longer offered. */
export function RecordPicker({ label, source, value, onChange, multiple = false, error, placeholder = 'Start typing…', disabled = false, hideLabel = false, required = false, mustChoose = false }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const pick = (item: PickItem) => {
    const has = value.some((v) => v.id === item.id);
    if (multiple) return onChange(has ? value.filter((v) => v.id !== item.id) : [...value, item]);
    onChange([item]);
    setOpen(false);
  };
  const chosen = (v: PickItem) => (
    <span key={v.id} className={cx('relative inline-flex max-w-full items-center gap-1.5 max-md:min-h-9', multiple && 'rounded border border-line bg-white py-0.5 pl-1.5')}>
      <ItemMark item={v} source={source} />
      <span className="truncate">{v.name}{v.gone && <span className="text-muted"> ({v.gone})</span>}</span>
      {!disabled && !required && (
        <IconButton label={`Remove ${v.name}`} className="size-6 max-md:size-9" onClick={() => onChange(value.filter((x) => x.id !== v.id))}>
          <X size={14} aria-hidden />
        </IconButton>
      )}
    </span>
  );
  return (
    <Field label={label} hideLabel={hideLabel} required={mustChoose} error={error} id={id}>
      <div className="relative flex min-h-10 flex-wrap items-center gap-1.5 rounded border border-line bg-white py-1 pr-9 pl-3">
        <Popover
          label={label}
          open={open}
          onOpenChange={setOpen}
          className="w-(--radix-popover-trigger-width)"
          trigger={
            <button
              id={id}
              type="button"
              disabled={disabled}
              aria-label={value.length ? `${label}: ${value.map((v) => v.name).join(', ')}` : label}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-note` : undefined}
              className={cx('absolute -inset-px flex items-center justify-end rounded border border-transparent pr-3 aria-invalid:border-danger', open && 'border-primary')}
            >
              <ChevronDown size={18} className="text-muted" aria-hidden />
            </button>
          }
        >
          <PickList label={`Search ${label}`} source={source} selected={value.map((v) => v.id)} onPick={pick} multiple={multiple} />
        </Popover>
        {value.length ? value.map(chosen) : (
          <span className="pointer-events-none relative flex items-center gap-2.5 text-faint"><Search size={14} className="text-muted" aria-hidden />{placeholder}</span>
        )}
      </div>
    </Field>
  );
}
