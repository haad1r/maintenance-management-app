import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Outlet, useMatch, useNavigate } from 'react-router';
import type { Page } from '@shared/filters';
import { api } from '../../api';
import { IconButton } from '../controls';
import { ErrorState, Skeleton } from '../display';
import { listUrl } from '../pickers/sources';
import { type Column, DataTable } from './DataTable';
import { BackToList } from './Split';
import { type ListState, useKeepList } from './state';

/** The open record or form, over a table or calendar. */
export function DetailsOver({ path, children }: { path: string; children: ReactNode }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const atList = useMatch(path) !== null;
  return (
    <div className="relative h-full">
      {children}
      {!atList && (
        <section aria-label="Details" className="absolute inset-y-0 right-0 z-30 flex w-[min(820px,90%)] flex-col rounded border border-line bg-white shadow-2xl max-md:w-full max-md:rounded-none max-md:border-0 max-md:shadow-none">
          <BackToList to={keep(path)} />
          <IconButton label="Close details" className="absolute top-3.5 -left-10 border border-line bg-white max-md:hidden" onClick={() => void navigate(keep(path))}><X size={18} aria-hidden /></IconButton>
          <Outlet />
        </section>
      )}
    </div>
  );
}

interface Props<T> {
  noun: string;
  path: string;
  resource: string;
  state: ListState;
  columns: Column<T>[];
  hidden: string[];
  empty: ReactNode;
  selection?: { ids: string[]; onChange(ids: string[]): void } | undefined;
  /** Takes the place of the count, for what can be done with the selection. */
  bar?: ReactNode;
}

/** A page of records as a table. */
export function TablePane<T extends { id: string }>({ noun, path, resource, state, columns, hidden, empty, selection, bar }: Props<T>) {
  const keep = useKeepList();
  const openId = useMatch(`${path}/:id/*`)?.params.id;
  const query = { q: state.q, filter: state.filters, sort: state.sort, limit: state.limit, offset: (state.page - 1) * state.limit };
  const { data, error, refetch, isPlaceholderData } = useQuery({ queryKey: [resource, 'table', query], queryFn: () => api<Page<T>>(listUrl(`/${resource}`, query)), placeholderData: keepPreviousData });
  // The last page can empty, for example when all its rows are deleted.
  const last = data && !isPlaceholderData ? Math.max(1, Math.ceil(data.total / state.limit)) : state.page;
  useEffect(() => {
    if (state.page > last) state.setPage(last);
  }, [state.page, last]);
  return (
    <DetailsOver path={path}>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : data.total === 0 ? empty : (
        <DataTable
          noun={noun}
          columns={columns.filter((c, i) => i === 0 || !hidden.includes(c.key))}
          rows={data.items}
          total={data.total}
          sort={state.sort}
          page={state.page}
          limit={state.limit}
          activeId={openId}
          linkTo={(r) => keep(`${path}/${r.id}`)}
          onSort={state.setSort}
          onPage={state.setPage}
          onLimit={state.setLimit}
          selection={selection}
          bar={bar}
        />
      )}
    </DetailsOver>
  );
}
