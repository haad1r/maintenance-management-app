import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Columns2, type LucideIcon, Table2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Outlet, type To, useMatch, useNavigate } from 'react-router';
import { OpenFirst } from './OpenFirst';
import type { Filter } from '@shared/filters';
import type { Permission } from '@shared/permissions';
import { useMe } from '../../api';
import { Button } from '../controls';
import { cx } from '../cx';
import { EmptyState, ErrorState, Skeleton } from '../display';
import { LoadMore } from '../LoadMore';
import type { PickSource } from '../pickers/sources';
import { useRemembered } from '../remembered';
import { usePages } from '../usePages';
import { type Column, ColumnChooser } from './DataTable';
import { FilterBar } from './FilterBar';
import { PageHeader, SortMenu, type ViewDef } from './PageHeader';
import { BackToList, detailPanel, listPanel, listSide, splitPage } from './Split';
import { type FilterDef, type SortDef, useKeepList, useListState } from './state';
import { TablePane } from './TablePane';

export interface ListConfig<T> {
  title: string;
  /** Lowercase plural, for "Showing 1 - 25 of 71 locations". */
  noun: string;
  /** The page's address. */
  path: string;
  /** The server's collection, which is also the first part of every query key. */
  resource: string;
  icon: LucideIcon;
  create: { label: string; needs: Permission };
  filters: FilterDef[];
  /** The first one, ascending, is used until another is chosen. */
  sorts: SortDef[];
  /** Descending instead. */
  newestFirst?: boolean;
  savedPage?: string;
  /** A short list with neither filters nor a choice of order. */
  plain?: boolean;
  row(item: T): ReactNode;
  /** Given together with a Table View. */
  columns?: Column<T>[];
  /** Records inside others are listed a level at a time, unless something is being searched for. */
  tree?: { source: PickSource; childCount(item: T): number; noun: string };
}

const VIEWS: ViewDef[] = [
  { value: 'panel', label: 'Panel View', icon: Columns2 },
  { value: 'table', label: 'Table View', icon: Table2 },
];
const PANEL_PAGE = 25;

export const panelClass = 'min-h-0 overflow-hidden rounded border border-line bg-white';

/** One entry in a list panel. */
export function PanelRow({ to, active, roomBelow = false, quiet = false, tall = false, children }: { to: To; active: boolean; roomBelow?: boolean; /** A fainter tint, for lists whose rows carry colours of their own. */ quiet?: boolean; tall?: boolean; children: ReactNode }) {
  return (
    <Link to={to} aria-current={active ? 'true' : undefined} className={cx('flex items-center gap-2 border-b border-l-4 border-b-line pr-4 pl-3 outline-offset-[-2px]', tall ? 'min-h-[98px] py-3.5' : 'min-h-16 py-2', roomBelow && '[&>:nth-child(2)]:pb-7 max-md:[&>:nth-child(2)]:pb-9', active ? cx('border-l-primary', quiet ? 'bg-row' : 'bg-tint') : 'border-l-transparent hover:bg-row')}>
      {children}
    </Link>
  );
}

/** The layout shared by every section: filters on top, then a list beside the open record, or a table. */
export function ListPage<T extends { id: string }>({ config }: { config: ListConfig<T> }) {
  const { title, noun, path, resource, icon, create, filters, sorts, savedPage, row, columns, tree } = config;
  const me = useMe();
  const keep = useKeepList();
  const navigate = useNavigate();
  const views = columns ? VIEWS : VIEWS.slice(0, 1);
  const state = useListState({ key: resource, filters, sorts, defaultSort: `${sorts[0]!.value}:${config.newestFirst ? 'desc' : 'asc'}`, views: views.map((v) => v.value) });
  const [hidden, setHidden] = useRemembered<string[]>(`columns:${resource}`, []);
  const atList = useMatch(path) !== null;
  const openId = useMatch(`${path}/:id/*`)?.params.id;
  const isTable = state.view === 'table';

  const byLevel = tree && !isTable && !state.q && !state.filters.length;
  const level: Filter[] = !byLevel ? [] : [state.inside ? { field: 'parent', op: 'in', values: [state.inside] } : { field: 'parent', op: 'is_empty' }];
  const query = { q: state.q, filter: [...state.filters, ...level], sort: state.sort };
  const panel = usePages<T>([resource, 'list'], `/${resource}`, query, PANEL_PAGE, !isTable);
  const parent = useQuery({ queryKey: [resource, 'name', state.inside], queryFn: () => tree!.source.get(state.inside!), enabled: !!byLevel && !!state.inside });

  const { items } = panel;
  const narrowed = !!state.q || state.filters.length > 0;
  const empty = (
    <EmptyState icon={icon} title={narrowed ? `No ${noun} match your search and filters.` : `No ${noun} yet.`}>
      {narrowed && <Button variant="outline" onClick={() => void navigate(path)}>Clear Search and Filters</Button>}
    </EmptyState>
  );

  let content;
  if (isTable) {
    content = <TablePane<T> noun={noun} path={path} resource={resource} state={state} columns={columns!} hidden={hidden} empty={empty} />;
  } else {
    content = (
      <div className="flex h-full gap-2">
        <section aria-label={title} className={cx(panelClass, 'flex w-[403px] shrink-0 flex-col', listPanel(!atList))}>
          {!config.plain && <SortMenu sorts={sorts} value={state.sort} onChange={state.setSort} />}
          {byLevel && state.inside && (
            <button type="button" onClick={() => state.setInside(null)} className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3 font-semibold hover:bg-hover">
              <ChevronLeft size={16} className="text-primary" aria-hidden />{parent.data?.name ?? 'Back'}
            </button>
          )}
          {!panel.data ? (panel.error ? <ErrorState error={panel.error} onRetry={() => void panel.refetch()} /> : <Skeleton />) : items.length === 0 ? empty : (
            <ul className="min-h-0 flex-1 overflow-y-auto">
              {items.map((i) => {
                const inside = tree?.childCount(i) ?? 0;
                return (
                  <li key={i.id} className="relative">
                    <PanelRow to={keep(`${path}/${i.id}`)} active={i.id === openId} roomBelow={inside > 0}>{row(i)}</PanelRow>
                    {inside > 0 && (
                      <button type="button" onClick={() => state.setInside(i.id)} className="absolute bottom-2 left-[72px] inline-flex h-6 max-md:h-8 items-center gap-2 rounded bg-tint px-2 text-[13px] font-medium text-primary-dark hover:bg-tint-line/50">
                        {inside} {tree!.noun}<ChevronRight size={13} aria-hidden />
                      </button>
                    )}
                  </li>
                );
              })}
              <li><LoadMore list={panel} /></li>
            </ul>
          )}
        </section>
        <section aria-label="Details" className={cx(panelClass, 'flex-1', detailPanel(!atList))}>
          <BackToList to={keep(path)} label={title} />
          {atList && items[0] && !panel.isPlaceholderData ? <OpenFirst to={keep(`${path}/${items[0].id}`)} /> : <Outlet />}
        </section>
      </div>
    );
  }

  return (
    <div className={cx('flex h-full flex-col gap-4 p-4', splitPage(!atList))}>
      <div className={listSide(!atList)}><PageHeader title={title} views={views} state={state} createLabel={me.permissions.includes(create.needs) ? create.label : undefined} createPath={`${path}/create`} /></div>
      {!config.plain && <div className={listSide(!atList, 'mt-2 max-md:mt-0')}>
        <FilterBar defs={filters} state={state} savedPage={savedPage}>
          {isTable && <ColumnChooser columns={columns!} hidden={hidden} onChange={setHidden} />}
        </FilterBar>
      </div>}
      <div className="min-h-0 flex-1">{content}</div>
    </div>
  );
}
