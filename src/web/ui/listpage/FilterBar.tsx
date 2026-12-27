import { useQueries } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import type { Filter } from '@shared/filters';
import { Button } from '../controls';
import { cx } from '../cx';
import { Popover } from '../overlays';
import { PickList } from '../pickers/PickList';
import { choices } from '../pickers/sources';
import { SavedFilters } from './SavedFilters';
import type { FilterDef, ListState } from './state';

/** Relative to today, so a saved filter stays right tomorrow. */
const DATE_PRESETS: { label: string; values: [string, string] }[] = [
  { label: 'Today', values: ['today', 'today'] },
  { label: 'Tomorrow', values: ['today+1', 'today+1'] },
  { label: 'Next 7 Days', values: ['today', 'today+7'] },
  { label: 'Next 30 Days', values: ['today', 'today+30'] },
  { label: 'Last 7 Days', values: ['today-7', 'today'] },
  { label: 'Last 30 Days', values: ['today-30', 'today'] },
];
const OPS: { op: Filter['op']; label: string }[] = [
  { op: 'in', label: 'Is' },
  { op: 'not_in', label: 'Is Not' },
  { op: 'is_empty', label: 'Is Empty' },
  { op: 'is_not_empty', label: 'Has Any' },
];

const calendarDay = (v: string | undefined) => (v && !v.startsWith('today') ? v : '');

function dateText([from = '', to = '']: string[]): string {
  const preset = DATE_PRESETS.find((p) => p.values[0] === from && p.values[1] === to);
  if (preset) return preset.label;
  if (from && to) return from === to ? from : `${from} to ${to}`;
  return from ? `From ${from}` : `Until ${to}`;
}

/** What the chip says about its filter, with names looked up for ids. */
function useSummary(def: FilterDef, filter: Filter | undefined): string {
  const { source } = def;
  const ids = source && filter?.values ? filter.values : [];
  const found = useQueries({ queries: ids.slice(0, 2).map((id) => ({ queryKey: [source!.key, 'name', id], queryFn: () => source!.get(id), staleTime: 60_000 })) });
  if (!filter) return '';
  if (filter.op === 'is_empty') return 'Empty';
  if (filter.op === 'is_not_empty') return 'Any';
  if (def.kind === 'date') return dateText(filter.values ?? []);
  const names = found.map((f) => f.data?.name ?? '…').join(', ');
  return `${filter.op === 'not_in' ? 'Not ' : ''}${names}${ids.length > 2 ? ` +${ids.length - 2}` : ''}`;
}

const optionClass = (on: boolean) => cx('rounded px-2 py-1 max-md:min-h-10 text-left', on ? 'bg-tint font-semibold text-primary' : 'hover:bg-hover');

function FilterEditor({ def, filter, onChange, onDone }: { def: FilterDef; filter: Filter | undefined; onChange(f: Filter | null): void; onDone(): void }) {
  const [op, setOp] = useState<Filter['op']>(filter?.op ?? 'in');
  const values = filter?.values ?? [];
  if (def.kind === 'date') {
    const [from = '', to = ''] = values;
    const set = (a: string, b: string) => onChange(a || b ? { field: def.field, op: 'between', values: [a, b] } : null);
    return (
      <div className="flex flex-col gap-2 p-3">
        <div className="grid grid-cols-2 gap-1">
          {DATE_PRESETS.map((p) => (
            <button key={p.label} type="button" aria-pressed={p.values[0] === from && p.values[1] === to} onClick={() => (set(...p.values), onDone())} className={optionClass(p.values[0] === from && p.values[1] === to)}>{p.label}</button>
          ))}
        </div>
        {(['From', 'To'] as const).map((side) => (
          <label key={side} className="flex items-center justify-between gap-3 text-muted">
            {side}
            <input type="date" max="9999-12-31" value={calendarDay(side === 'From' ? from : to)} onChange={(e) => (side === 'From' ? set(e.target.value, calendarDay(to)) : set(calendarDay(from), e.target.value))} className="h-9 max-md:h-10 rounded border border-line px-2 text-ink" />
          </label>
        ))}
        <button type="button" aria-pressed={filter?.op === 'is_empty'} onClick={() => (onChange({ field: def.field, op: 'is_empty' }), onDone())} className={optionClass(filter?.op === 'is_empty')}>No date</button>
      </div>
    );
  }
  const chooseOp = (next: Filter['op']) => {
    setOp(next);
    if (next === 'is_empty' || next === 'is_not_empty') onChange({ field: def.field, op: next });
    else onChange(values.length ? { field: def.field, op: next, values } : null);
  };
  const single = def.kind === 'one';
  return (
    <>
      {!single && (
        <div role="group" aria-label="How to match" className="flex gap-1 border-b border-line p-2 text-[13px]">
          {OPS.map((o) => <button key={o.op} type="button" aria-pressed={op === o.op} onClick={() => chooseOp(o.op)} className={optionClass(op === o.op)}>{o.label}</button>)}
        </div>
      )}
      {(op === 'in' || op === 'not_in') && (
        <PickList label={`Search ${def.label}`} source={def.source!} selected={values} multiple={!single} onPick={({ id }) => {
          const next = single ? [id] : values.includes(id) ? values.filter((v) => v !== id) : [...values, id];
          onChange(next.length ? { field: def.field, op, values: next } : null);
          if (single) onDone();
        }} />
      )}
    </>
  );
}

const chip = 'inline-flex h-8 max-md:h-10 items-center gap-2.5 rounded border bg-white px-2.5 text-[14px] whitespace-nowrap hover:bg-hover';

function FilterChip({ def, filter, startOpen, onChange }: { def: FilterDef; filter: Filter | undefined; startOpen: boolean; onChange(f: Filter | null): void }) {
  const [open, setOpen] = useState(startOpen);
  const summary = useSummary(def, filter);
  const text = summary ? `${def.label}: ${summary}` : def.label;
  const Icon = def.icon;
  return (
    <span className="inline-flex">
      <Popover label={def.label} open={open} onOpenChange={setOpen} trigger={
        <button type="button" aria-label={text} className={cx(chip, 'max-w-80 max-md:max-w-56', filter ? 'rounded-r-none border-primary bg-tint text-primary' : 'border-line')}>
          <Icon size={14} className="shrink-0 text-primary" aria-hidden />
          <span className="truncate">{text}</span>
        </button>
      }>
        <FilterEditor def={def} filter={filter} onChange={onChange} onDone={() => setOpen(false)} />
      </Popover>
      {filter && (
        <button type="button" aria-label={`Clear ${def.label}`} onClick={() => onChange(null)} className="inline-flex h-8 max-md:h-10 max-md:px-3 items-center rounded-r border border-l-0 border-primary bg-tint px-2 text-primary hover:bg-hover">
          <X size={14} aria-hidden />
        </button>
      )}
    </span>
  );
}

export function FilterBar({ defs, state, savedPage, children }: { defs: FilterDef[]; state: ListState; savedPage?: string | undefined; children?: ReactNode }) {
  const [added, setAdded] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const picked = useRef(false);
  const { filters } = state;
  const has = (field: string) => filters.some((f) => f.field === field);
  const onPage = [...defs.filter((d) => d.shown), ...defs.filter((d) => !d.shown && (added.includes(d.field) || has(d.field)))];
  const rest = defs.filter((d) => !onPage.includes(d));
  const change = (field: string, f: Filter | null) => {
    if (!f) setAdded((list) => list.filter((a) => a !== field));
    state.setFilters(f ? (has(field) ? filters.map((x) => (x.field === field ? f : x)) : [...filters, f]) : filters.filter((x) => x.field !== field));
  };
  return (
    <div className="flex items-start justify-between gap-4 max-md:-mx-3 max-md:gap-2 max-md:overflow-x-auto max-md:px-3 max-md:py-0.5">
      <div className="flex flex-wrap gap-2 max-md:shrink-0 max-md:flex-nowrap">
        {onPage.map((d) => (
          <FilterChip key={d.field} def={d} filter={filters.find((f) => f.field === d.field)} startOpen={added.includes(d.field)} onChange={(f) => change(d.field, f)} />
        ))}
        {rest.length > 0 && (
          <Popover label="Add Filter" open={adding} onOpenChange={setAdding} onCloseAutoFocus={(e) => {
            // The chosen filter has just opened; taking focus back would close it again.
            if (picked.current) e.preventDefault();
            picked.current = false;
          }} trigger={
            <button type="button" className={cx(chip, 'border-line')}><Plus size={14} className="text-primary" aria-hidden />Add Filter</button>
          }>
            <PickList label="Find a filter" selected={[]} source={choices(rest.map((d) => ({ value: d.field, label: d.label })))} onPick={(item) => {
              picked.current = true;
              setAdding(false);
              setAdded((list) => [...list, item.id]);
            }} />
          </Popover>
        )}
        {filters.length > 0 && <Button variant="text" size="sm" onClick={() => (setAdded([]), state.setFilters([]))}>Clear All</Button>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {savedPage && <SavedFilters page={savedPage} state={state} />}
        {children}
      </div>
    </div>
  );
}
