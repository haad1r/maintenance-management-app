import { ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, ChevronUp, Settings } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, type To } from 'react-router';
import { Checkbox, IconButton, Select } from '../controls';
import { cx } from '../cx';
import { Popover } from '../overlays';
import { usePhone } from '../usePhone';
import { PAGE_SIZES } from './state';

export interface Column<T> {
  key: string;
  label: string;
  /** The server's name for sorting by this column. */
  sort?: string;
  width?: number;
  render(row: T): ReactNode;
}

interface Props<T> {
  noun: string;
  columns: Column<T>[];
  rows: T[];
  total: number;
  sort: string;
  page: number;
  limit: number;
  /** Where a row leads, if anywhere. */
  linkTo(row: T): To | undefined;
  /** Shown at the end of a row, such as a menu. */
  actions?(row: T): ReactNode;
  activeId?: string | undefined;
  onSort(sort: string): void;
  onPage(page: number): void;
  onLimit(limit: number): void;
  /** Takes the place of the count. */
  bar?: ReactNode;
  /** Whether a line sets the first column apart. */
  divided?: boolean;
  selection?: { ids: string[]; onChange(ids: string[]): void } | undefined;
}

/** Up to seven page numbers around the current one; null marks a gap. */
function pageNumbers(page: number, last: number): (number | null)[] {
  const near = [1, page - 1, page, page + 1, last].filter((n) => n >= 1 && n <= last);
  const list = [...new Set(near)].sort((a, b) => a - b);
  return list.flatMap((n, i) => (i && n - list[i - 1]! > 1 ? [null, n] : [n]));
}

function MaybeLink({ to, children }: { to: To | undefined; children: ReactNode }) {
  return to ? <Link to={to} className="flex min-w-0 items-center gap-2 hover:underline">{children}</Link> : <span className="flex min-w-0 items-center gap-2">{children}</span>;
}

export function DataTable<T extends { id: string; name?: string; title?: string }>({ noun, columns, rows, total, sort, page, limit, linkTo, activeId, onSort, onPage, onLimit, selection, bar, actions, divided = true }: Props<T>) {
  const last = Math.max(1, Math.ceil(total / limit));
  const [sorted, direction] = sort.split(':');
  const picked = rows.filter((r) => selection?.ids.includes(r.id)).length;
  const phone = usePhone();
  const frozen = cx('sticky left-0 z-10 max-md:static', divided && 'border-r-2 max-md:border-r-0');
  return (
    <section className="flex h-full min-h-0 flex-col rounded border border-line bg-white">
      {bar ?? <p role="status" className="border-b border-line px-4 py-2.5 text-muted">
        {total ? `Showing ${(page - 1) * limit + 1} - ${Math.min(page * limit, total)} of ${total} ${noun}` : `No ${noun}`}
      </p>}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-max min-w-full border-separate border-spacing-0 text-left">
          <thead className="sticky top-0 z-20 bg-white">
            <tr>
              {columns.map((c, i) => (
                <th key={c.key} scope="col" aria-label={c.label} aria-sort={c.sort && c.sort === sorted ? (direction === 'asc' ? 'ascending' : 'descending') : undefined} style={{ minWidth: phone && !i ? 240 : (c.width ?? (i ? 160 : 400)) }}
                  className={cx('h-14 border-b border-line bg-white px-4 font-medium text-muted', i === 0 && frozen)}>
                  <span className="flex items-center gap-6">
                    {i === 0 && selection && (
                      <Checkbox hideLabel label={`Select all ${noun} on this page`} checked={picked === 0 ? false : picked === rows.length ? true : 'indeterminate'}
                        onChange={(on) => selection.onChange(on ? [...new Set([...selection.ids, ...rows.map((r) => r.id)])] : selection.ids.filter((id) => !rows.some((r) => r.id === id)))} />
                    )}
                    {c.sort ? (
                      <button type="button" className="inline-flex items-center gap-2" onClick={() => onSort(`${c.sort}:${c.sort === sorted && direction === 'asc' ? 'desc' : 'asc'}`)}>
                        {c.label}
                        {c.sort !== sorted ? <ChevronsUpDown size={13} aria-hidden /> : direction === 'asc' ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
                      </button>
                    ) : c.label}
                  </span>
                </th>
              ))}
              {actions && <th scope="col" className="w-14 border-b border-line bg-white"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cx('group', r.id === activeId && 'bg-tint')}>
                {columns.map((c, i) => (
                  <td key={c.key} className={cx('h-14 border-b border-line px-4', i === 0 && frozen, i === 0 && (r.id === activeId ? 'bg-tint' : 'bg-white'))}>
                    {i === 0 ? (
                      <span className="flex items-center gap-6">
                        {selection && (
                          <Checkbox hideLabel label={`Select ${r.name ?? r.title ?? ''}`} checked={selection.ids.includes(r.id)} onChange={(on) => selection.onChange(on ? [...selection.ids, r.id] : selection.ids.filter((id) => id !== r.id))} />
                        )}
                        <MaybeLink to={linkTo(r)}>{c.render(r)}</MaybeLink>
                      </span>
                    ) : (c.render(r) || '—')}
                  </td>
                ))}
                {actions && <td className="h-14 border-b border-line pr-3 text-right">{actions(r)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="flex items-center justify-end gap-4 border-t border-line px-4 py-2 max-md:justify-between max-md:gap-2 max-md:px-2">
        <span className="text-muted max-md:hidden" aria-hidden>Results per page</span>
        <Select hideLabel label="Results per page" className="w-18" value={String(limit)} onChange={(v) => onLimit(Number(v))} options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))} />
        <nav aria-label="Pages" className="flex items-center gap-1">
          <IconButton label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={18} aria-hidden /></IconButton>
          {pageNumbers(page, last).map((n, i) => n === null ? <span key={`gap${i}`} className="px-1 text-muted">…</span> : (
            <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)} className={cx('h-9 min-w-8 max-md:h-10 rounded px-2', n === page ? 'bg-tint text-primary' : 'hover:bg-hover')}>{n}</button>
          ))}
          <IconButton label="Next page" disabled={page >= last} onClick={() => onPage(page + 1)}><ChevronRight size={18} aria-hidden /></IconButton>
        </nav>
      </footer>
    </section>
  );
}

/** The first column always stays, since it names the row. */
export function ColumnChooser({ columns, hidden, onChange }: { columns: { key: string; label: string }[]; hidden: string[]; onChange(hidden: string[]): void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover label="Columns" align="end" className="w-60" open={open} onOpenChange={setOpen} trigger={<IconButton label="Choose columns"><Settings size={18} aria-hidden /></IconButton>}>
      <div className="flex flex-col gap-3 overflow-y-auto p-4">
        {columns.slice(1).map((c) => (
          <Checkbox key={c.key} label={c.label} checked={!hidden.includes(c.key)} onChange={(on) => onChange(on ? hidden.filter((h) => h !== c.key) : [...hidden, c.key])} />
        ))}
      </div>
    </Popover>
  );
}
