import { Columns2, ListChecks, MapPin, Network, Table2, Tag, User, Users } from 'lucide-react';
import { Outlet, type RouteObject, useMatch, useNavigate, useParams } from 'react-router';
import { OpenFirst } from '../../ui/listpage/OpenFirst';
import { BackToList, detailPanel, listPanel, listSide, splitPage } from '../../ui/listpage/Split';
import type { Category } from '@shared/contracts/category';
import type { Procedure } from '@shared/contracts/procedure';
import { useCan, useMe } from '../../api';
import { categoryIcons } from '../../ui/categoryIcons';
import { Button } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { EmptyState, ErrorState, IconTile, Skeleton, Tabs } from '../../ui/display';
import { type Column, ColumnChooser } from '../../ui/listpage/DataTable';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { panelClass, PanelRow } from '../../ui/listpage/ListPage';
import { PageHeader, SortMenu, type ViewDef } from '../../ui/listpage/PageHeader';
import { type FilterDef, type ListState, useKeepList, useListParams, useListState } from '../../ui/listpage/state';
import { TablePane } from '../../ui/listpage/TablePane';
import { LoadMore } from '../../ui/LoadMore';
import { assetSource, categorySource, locationSource, personSource, teamSource } from '../../ui/pickers/sources';
import { useRemembered } from '../../ui/remembered';
import { usePages } from '../../ui/usePages';
import { kind, ProcedureDetail } from './ProcedureDetail';
import { EditProcedure, NewProcedure } from './ProcedureEditor';

const VIEWS: ViewDef[] = [{ value: 'panel', label: 'Panel View', icon: Columns2 }, { value: 'table', label: 'Table View', icon: Table2 }];
const FILTERS: FilterDef[] = [
  { field: 'category', label: 'Category', icon: Tag, shown: true, source: categorySource },
  { field: 'team', label: 'Teams in Charge', icon: Users, shown: true, source: teamSource },
  { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
  { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
  { field: 'creator', label: 'Created By', icon: User, source: personSource },
];
const SORTS = [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Updated On' }];
const COLUMNS: Column<Procedure>[] = [
  { key: 'name', label: 'Name', width: 320, sort: 'name', render: (p) => p.name },
  { key: 'fields', label: 'Fields', width: 90, render: (p) => p.fieldCount },
  { key: 'categories', label: 'Categories', width: 200, render: (p) => p.categories.map((c) => c.name).join(', ') },
  { key: 'teams', label: 'Teams in Charge', width: 200, render: (p) => p.inCharge.map((t) => t.name).join(', ') },
  { key: 'createdBy', label: 'Created By', width: 180, render: (p) => p.createdBy?.name },
  { key: 'updatedAt', label: 'Updated On', width: 130, sort: 'updatedAt', render: (p) => <OnDay at={p.updatedAt} /> },
];

function useGroup(name: string, state: ListState, tab: 'templates' | 'drafts', mine: boolean, enabled: boolean) {
  const { user } = useMe();
  const filter = [...state.filters, { field: 'creator', op: mine ? ('in' as const) : ('not_in' as const), values: [user.id] }];
  return { name, ...usePages<Procedure>(['procedures', 'list', name], `/procedures?tab=${tab}`, { q: state.q, filter, sort: state.sort }, 25, enabled) };
}

function Row({ procedure: p, active }: { procedure: Procedure; active: boolean }) {
  const keep = useKeepList();
  return (
    <li>
      <PanelRow to={keep(`/procedures/${p.id}`)} active={active}>
        <IconTile icon={ListChecks} />
        <span className="ml-1 flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate">{p.name}</span>
          {p.categories.length > 0 && <span className="flex flex-wrap gap-x-3 text-[13px] text-muted">{p.categories.map((c) => {
            const Icon = categoryIcons[c.icon as Category['icon']] ?? categoryIcons.tag;
            return <span key={c.id} className="inline-flex items-center gap-1"><Icon size={12} style={{ color: `var(--color-c-${c.colour})` }} aria-hidden />{c.name}</span>;
          })}</span>}
        </span>
        <span className="shrink-0 self-start pt-2 text-[13px] text-muted">{p.fieldCount} {p.fieldCount === 1 ? 'field' : 'fields'}</span>
      </PanelRow>
    </li>
  );
}

function Panel({ state }: { state: ListState }) {
  const [params] = useListParams();
  const tab = params.get('tab') === 'drafts' ? 'drafts' : 'templates';
  const keep = useKeepList();
  const navigate = useNavigate();
  const atList = useMatch('/procedures') !== null;
  const openId = useMatch('/procedures/:id/*')?.params.id;
  // Drafts are only ever one's own.
  const all = [useGroup('My Templates', state, 'templates', true, tab === 'templates'), useGroup('All Procedures', state, 'templates', false, tab === 'templates'), useGroup('My Drafts', state, 'drafts', true, tab === 'drafts')];
  const groups = tab === 'drafts' ? all.slice(2) : all.slice(0, 2);
  const failed = groups.find((g) => g.error && !g.data);
  const ready = groups.every((g) => g.data);
  const filled = groups.filter((g) => g.total > 0);
  const first = filled[0]?.items[0];
  const narrowed = !!state.q || state.filters.length > 0;
  return (
    <div className="flex h-full gap-2">
      <section aria-label="Procedures" className={cx(panelClass, 'flex w-[403px] shrink-0 flex-col', listPanel(!atList))}>
        <Tabs fill label="Procedures" value={tab} onChange={(next) => void navigate({ pathname: '/procedures', search: next === 'drafts' ? '?tab=drafts' : '' })} tabs={[{ value: 'templates', label: 'Templates' }, { value: 'drafts', label: 'Drafts' }]} />
        <SortMenu sorts={SORTS} value={state.sort} onChange={state.setSort} />
        {failed ? <ErrorState error={failed.error} onRetry={() => groups.forEach((g) => void g.refetch())} /> : !ready ? <Skeleton /> : !first ? (
          <EmptyState icon={ListChecks} title={narrowed ? 'No procedures match your search and filters.' : tab === 'drafts' ? 'You have no drafts. Only you can see yours.' : 'No procedures yet.'}>
            {narrowed && <Button variant="outline" onClick={() => void navigate('/procedures')}>Clear Search and Filters</Button>}
          </EmptyState>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {filled.map((g) => (
              <section key={g.name} aria-label={g.name}>
                {tab === 'templates' && <h2 className="px-3 pt-3.5 pb-2 font-semibold">{g.name}</h2>}
                <ul>{g.items.map((p) => <Row key={p.id} procedure={p} active={p.id === openId} />)}</ul>
                <LoadMore list={g} />
              </section>
            ))}
          </div>
        )}
      </section>
      <section aria-label="Details" className={cx(panelClass, 'flex-1', detailPanel(!atList))}>
        {!atList && <BackToList to={keep('/procedures')} label="Procedure Library" />}
        {atList && ready && first && !groups.some((g) => g.isPlaceholderData) ? <OpenFirst to={keep(`/procedures/${first.id}`)} /> : <Outlet />}
      </section>
    </div>
  );
}

function ProceduresPage() {
  const state = useListState({ key: 'procedures', filters: FILTERS, sorts: SORTS, defaultSort: 'name:asc', views: VIEWS.map((v) => v.value) });
  const [hidden, setHidden] = useRemembered<string[]>('columns:procedures', []);
  const canCreate = useCan('procedure.create');
  const isTable = state.view === 'table';
  const isOpen = useMatch('/procedures') === null;
  return (
    <div className={cx('flex h-full flex-col gap-4 p-4', splitPage(isOpen))}>
      <div className={listSide(isOpen, 'flex flex-col gap-4 max-md:gap-3')}>
      <PageHeader title="Procedure Library" searchLabel="Search Procedure Templates" views={VIEWS} state={state} createLabel={canCreate ? 'New Procedure Template' : undefined} createPath="/procedures/create" />
      <div className="md:mt-2"><FilterBar defs={FILTERS} state={state}>{isTable && <ColumnChooser columns={COLUMNS} hidden={hidden} onChange={setHidden} />}</FilterBar></div>
      </div>
      <div className="min-h-0 flex-1">
        {isTable ? <TablePane<Procedure> noun="procedures" path="/procedures" resource="procedures" state={state} columns={COLUMNS} hidden={hidden} empty={<EmptyState icon={ListChecks} title="No procedures to show." />} /> : <Panel state={state} />}
      </div>
    </div>
  );
}

function One() {
  const id = useParams().id!;
  return <Loaded<Procedure> key={id} kind={kind} id={id} icon={ListChecks}>{(record) => <ProcedureDetail record={record} />}</Loaded>;
}

export const procedureRoutes: RouteObject[] = [
  { path: '/procedures', element: <ProceduresPage />, children: [{ path: ':id', element: <One /> }] },
  // The editor fills the page.
  { path: '/procedures/create', element: <NewProcedure /> },
  { path: '/procedures/:id/edit', element: <EditProcedure /> },
];
