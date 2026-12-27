import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useState } from 'react';
import { cx } from '../cx';
import { Avatar, ErrorState } from '../display';
import type { PickItem, PickSource } from './sources';

export function useDebounced<T>(value: T, ms = 250): T {
  const [late, setLate] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return late;
}

export function ItemMark({ item, source, size = 20 }: { item: PickItem; source: PickSource; size?: number }) {
  if (item.kind) return <Avatar name={item.name} src={item.avatarUrl ?? null} size={size} {...(item.colour ? { colour: item.colour } : {})} />;
  const Icon = source.icon;
  return Icon ? <Icon size={size * 0.8} className="shrink-0 text-primary" aria-hidden /> : null;
}

const loadQuery = (source: PickSource, q: string, parentId: string | null) => ({
  queryKey: [source.key, 'pick', q, parentId],
  queryFn: () => source.load(q, parentId),
});

/** A search box with its choices below. Arrow keys move, Enter chooses, right and left open and close a branch. */
export function PickList({ label, source, selected, onPick, multiple = false }: { label: string; source: PickSource; selected: string[]; onPick(item: PickItem): void; multiple?: boolean }) {
  const id = useId();
  const [text, setText] = useState('');
  const [expanded, setExpanded] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const late = useDebounced(text.trim(), 200);
  const q = source.key.startsWith('choices:') ? text.trim() : late;
  const top = useQuery({ ...loadQuery(source, q, null), placeholderData: keepPreviousData });
  const branches = useQueries({ queries: expanded.map((parent) => loadQuery(source, '', parent)) });

  const rows: { item: PickItem; depth: number }[] = [];
  const add = (items: PickItem[], depth: number) => {
    for (const item of items) {
      rows.push({ item, depth });
      const branch = q ? -1 : expanded.indexOf(item.id);
      if (branch >= 0) add(branches[branch]?.data?.items ?? [], depth + 1);
    }
  };
  add(top.data?.items ?? [], 0);
  const at = Math.max(0, rows.findIndex((r) => r.item.id === activeId));
  const active = rows[at];
  const toggle = (parent: string) => setExpanded((list) => (list.includes(parent) ? list.filter((e) => e !== parent) : [...list, parent]));

  const move = (to: number) => {
    const row = rows[Math.min(Math.max(to, 0), rows.length - 1)];
    if (!row) return;
    setActiveId(row.item.id);
    document.getElementById(`${id}-${row.item.id}`)?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const isOpen = active && expanded.includes(active.item.id);
    if (e.key === 'ArrowDown') move(at + 1);
    else if (e.key === 'ArrowUp') move(at - 1);
    else if (e.key === 'Enter' && active) onPick(active.item);
    else if (e.key === 'ArrowRight' && !text && active?.item.childCount && !isOpen) toggle(active.item.id);
    else if (e.key === 'ArrowLeft' && !text && active && isOpen) toggle(active.item.id);
    else return;
    e.preventDefault();
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="m-2 flex h-9 shrink-0 max-md:h-11 items-center gap-2 rounded border border-line px-2.5 focus-within:border-primary">
        <Search size={15} className="shrink-0 text-muted" aria-hidden />
        <input
          role="combobox"
          aria-label={label}
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={active ? `${id}-${active.item.id}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          placeholder="Search"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActiveId(null);
          }}
          onKeyDown={onKeyDown}
          className="w-full min-w-0 outline-none placeholder:text-faint"
        />
      </div>
      {top.error && <ErrorState error={top.error} onRetry={() => void top.refetch()} />}
      <ul id={`${id}-list`} role="listbox" aria-label={label} aria-multiselectable={multiple || undefined} className="max-h-72 overflow-y-auto pb-1 max-md:max-h-none max-md:min-h-0">
        {rows.map(({ item, depth }) => {
          const isOpen = expanded.includes(item.id);
          const isSelected = selected.includes(item.id);
          return (
            <li
              key={item.id}
              id={`${id}-${item.id}`}
              role="option"
              aria-selected={isSelected}
              onClick={() => onPick(item)}
              onMouseMove={() => setActiveId(item.id)}
              style={{ paddingLeft: 12 + depth * 20 }}
              className={cx('flex min-h-9 max-md:min-h-11 items-center gap-2 py-1 pr-3', item.id === active?.item.id && 'bg-tint')}
            >
              {!q && !!item.childCount && (
                <span aria-hidden onClick={(e) => (e.stopPropagation(), toggle(item.id))} className="-ml-1 rounded p-0.5 text-muted hover:bg-white">
                  {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </span>
              )}
              <ItemMark item={item} source={source} />
              <span className="min-w-0">
                <span className="block truncate">{item.name}</span>
                {item.detail && (q || item.childCount === undefined) && <span className="block truncate text-xs text-muted">{item.detail}</span>}
              </span>
              {isSelected && <Check size={16} className="ml-auto shrink-0 text-primary" aria-hidden />}
            </li>
          );
        })}
      </ul>
      {top.isSuccess && !rows.length && <p className="px-3 pb-3 text-muted">Nothing found.</p>}
      {top.isPending && <p className="px-3 pb-3 text-muted">Loading…</p>}
      {top.data?.more && <p className="border-t border-line px-3 py-2 text-xs text-muted">More than 100 results. Type to narrow them down.</p>}
    </div>
  );
}
