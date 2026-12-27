import { ChevronDown, type LucideIcon, Plus, Search } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { cx } from '../cx';
import { Menu, type MenuItem, SplitButton } from '../overlays';
import { useDebounced } from '../pickers/PickList';
import { type ListState, type SortDef, useKeepList } from './state';

export interface ViewDef {
  value: string;
  label: string;
  icon: LucideIcon;
}

function SearchBox({ label, state }: { label: string; state: ListState }) {
  const [text, setText] = useState(state.q);
  const [sent, setSent] = useState(state.q);
  const [seen, setSeen] = useState(state.q);
  if (state.q !== seen) {
    setSeen(state.q);
    // The address changed some other way, such as the Back button.
    if (state.q !== sent) {
      setSent(state.q);
      setText(state.q);
    }
  }
  const late = useDebounced(text.trim());
  useEffect(() => {
    if (late !== sent && late === text.trim()) {
      setSent(late);
      state.setQ(late);
    }
  }, [late]);
  return (
    <div className="flex h-10 w-[400px] min-w-40 shrink max-md:w-auto max-md:min-w-0 max-md:flex-1 items-center gap-3 rounded border border-line px-3.5 focus-within:border-primary">
      <Search size={17} className="shrink-0" aria-hidden />
      <input type="search" aria-label={label} placeholder={label} value={text} onChange={(e) => setText(e.target.value)} className="w-full min-w-0 outline-none placeholder:text-faint" />
    </div>
  );
}

/** Title, view switcher, search and the main action. */
export function PageHeader({ title, views = [], state, createLabel, createPath = '', createMenu = [], searchLabel = `Search ${title}`, action }: { title: string; searchLabel?: string; /** In place of the create button. */ action?: ReactNode; views?: ViewDef[]; state: ListState; createLabel?: string | undefined; createPath?: string; /** Other ways to create. */ createMenu?: MenuItem[] }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const view = views.find((v) => v.value === state.view);
  return (
    <div className="flex items-center gap-5 max-md:flex-wrap max-md:gap-x-3 max-md:gap-y-2">
      <h1 className="text-[32px] leading-10 font-bold whitespace-nowrap max-md:text-2xl">{title}</h1>
      {view && views.length > 1 && (
        <Menu label="Views" align="start" items={views.map((v) => ({ label: v.label, icon: <v.icon size={16} aria-hidden />, selected: v === view, onSelect: () => state.setView(v.value) }))} trigger={
          <button type="button" className="inline-flex items-center gap-2 rounded px-1 py-1 whitespace-nowrap hover:bg-hover max-md:ml-auto max-md:h-10 max-md:px-2"><view.icon size={18} className="text-muted" aria-hidden />{view.label}<ChevronDown size={16} aria-hidden /></button>
        } />
      )}
      <div className={cx('ml-auto flex min-w-0 items-center max-md:ml-0 max-md:w-full', action ? 'gap-4' : 'gap-2')}>
        <SearchBox label={searchLabel} state={state} />
        {action}
        {createLabel && <SplitButton items={createMenu} menuLabel="More ways to create" icon={<Plus size={17} aria-hidden />} onClick={() => void navigate(keep(createPath))}><span className="max-md:sr-only">{createLabel}</span></SplitButton>}
      </div>
    </div>
  );
}

export function SortMenu({ sorts, value, onChange, children }: { sorts: SortDef[]; value: string; onChange(sort: string): void; children?: ReactNode }) {
  const options = sorts.flatMap((s) => [
    { value: `${s.value}:asc`, field: s.label, order: s.asc ?? 'Ascending Order' },
    { value: `${s.value}:desc`, field: s.label, order: s.desc ?? 'Descending Order' },
  ]);
  const now = options.find((o) => o.value === value);
  return (
    <div className="flex h-10 shrink-0 items-center gap-2.5 border-b border-line px-3">
      <span className="text-muted">Sort By:</span>
      <Menu label="Sort by" align="start" items={options.map((o) => ({ label: `${o.field}: ${o.order}`, selected: o === now, onSelect: () => onChange(o.value) }))} trigger={
        <button type="button" className="inline-flex items-center gap-1 rounded text-accent max-md:h-10 max-md:min-w-0 max-md:text-left"><span><span className="font-medium">{now?.field}</span>: {now?.order}</span><ChevronDown size={14} aria-hidden /></button>
      } />
      {children}
    </div>
  );
}
