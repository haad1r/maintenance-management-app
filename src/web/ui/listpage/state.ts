import type { LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { z } from 'zod';
import { filterSchema, type Filter } from '@shared/filters';
import type { PickSource } from '../pickers/sources';
import { useRemembered } from '../remembered';

export interface FilterDef {
  field: string;
  label: string;
  icon: LucideIcon;
  /** Always on the page; the others come from Add Filter. */
  shown?: boolean;
  /** `pick` chooses from a list, `one` takes a single answer, `date` a range of days. */
  kind?: 'pick' | 'one' | 'date';
  source?: PickSource;
}
export interface SortDef {
  value: string;
  label: string;
  asc?: string;
  desc?: string;
}

export const PAGE_SIZES = [10, 25, 50, 100];

function readFilters(text: string | null, defs: FilterDef[]): Filter[] {
  try {
    const parsed = z.array(filterSchema).safeParse(JSON.parse(text ?? '[]'));
    return parsed.success ? parsed.data.filter((f) => defs.some((d) => d.field === f.field)) : [];
  } catch {
    return [];
  }
}

/** Changes the address of the same page. What else is known about the visit, such as that the page opened this record by itself, stays. */
export function useListParams(): [URLSearchParams, (change: (p: URLSearchParams) => void) => void] {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  return [params, (change) => setParams((old) => {
    const next = new URLSearchParams(old);
    change(next);
    return next;
  }, { replace: true, state })];
}

interface Defaults {
  /** Names what is remembered in this browser. */
  key: string;
  filters: FilterDef[];
  sorts: SortDef[];
  defaultSort: string | ((view: string) => string);
  views: string[];
}

/** Everything about a list lives in the address, so it survives a reload and can be shared. */
export function useListState({ key, filters: defs, sorts, defaultSort, views }: Defaults) {
  const [params, changeParams] = useListParams();
  const [rememberedView, rememberView] = useRemembered(`view:${key}`, views[0]!);
  const filterText = params.get('filter');
  const filters = useMemo(() => readFilters(filterText, defs), [filterText, defs]);

  const update = (change: Record<string, string | null>) =>
    changeParams((next) => {
      // A different list starts at its first page.
      if (!('page' in change)) next.delete('page');
      for (const [k, v] of Object.entries(change)) v ? next.set(k, v) : next.delete(k);
    });
  // Remembered once it shows, since an open form may keep the person where they are.
  const chosen = useRef<string | null>(null);
  const viewParam = params.get('view');
  useEffect(() => {
    if (viewParam && viewParam === chosen.current) rememberView(viewParam);
  }, [viewParam]);

  const [field, direction] = (params.get('sort') ?? '').split(':');
  const validSort = sorts.some((s) => s.value === field) && (direction === 'asc' || direction === 'desc');
  const wantedView = viewParam ?? rememberedView;
  const view = views.includes(wantedView) ? wantedView : views[0]!;
  const limit = Number(params.get('limit'));
  return {
    q: params.get('q') ?? '',
    filters,
    sort: validSort ? `${field}:${direction}` : typeof defaultSort === 'function' ? defaultSort(view) : defaultSort,
    view,
    page: Math.max(1, Math.floor(Number(params.get('page'))) || 1),
    limit: PAGE_SIZES.includes(limit) ? limit : 25,
    /** The record whose sub-records are listed. */
    inside: params.get('in'),
    setQ: (q: string) => update({ q }),
    setFilters: (list: Filter[], sort?: string | null) => update({ filter: list.length ? JSON.stringify(list) : null, ...(sort ? { sort } : {}) }),
    setSort: (sort: string) => update({ sort }),
    setView: (view: string) => {
      chosen.current = view;
      update({ view });
    },
    setPage: (page: number) => update({ page: page > 1 ? String(page) : null }),
    setLimit: (n: number) => update({ limit: String(n) }),
    setInside: (id: string | null) => update({ in: id, q: null, filter: null }),
  };
}
export type ListState = ReturnType<typeof useListState>;

/** Links that stay within the same filtered list. */
export function useKeepList(): (pathname: string) => { pathname: string; search: string } {
  const { search } = useLocation();
  return (pathname) => ({ pathname, search });
}
