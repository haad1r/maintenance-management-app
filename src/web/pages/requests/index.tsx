import { ChevronDown, ChevronUp, CircleAlert, Import, MapPin, Network, Tag, User } from 'lucide-react';
import { Outlet, type RouteObject, useMatch, useParams } from 'react-router';
import { OpenFirst } from '../../ui/listpage/OpenFirst';
import { BackToList, detailPanel, listPanel, listSide, splitPage } from '../../ui/listpage/Split';
import type { RequestStatus, WorkRequest } from '@shared/contracts/request';
import { useCan, useMe } from '../../api';
import { cx } from '../../ui/cx';
import { Loaded } from '../../ui/detail/Detail';
import { EmptyState, ErrorState, IconTile, Skeleton } from '../../ui/display';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { panelClass, PanelRow } from '../../ui/listpage/ListPage';
import { PageHeader } from '../../ui/listpage/PageHeader';
import { type FilterDef, type ListState, useKeepList, useListState } from '../../ui/listpage/state';
import { LoadMore } from '../../ui/LoadMore';
import { assetSource, choices, locationSource, personSource } from '../../ui/pickers/sources';
import { useRemembered } from '../../ui/remembered';
import { REQUEST_STATUS, RequestBadge } from '../../ui/RequestStatus';
import { usePages } from '../../ui/usePages';
import { PRIORITY } from '../../ui/workorder';
import { RequestDetail } from './RequestDetail';
import { kind, RequestForm } from './RequestForm';

const labelled = (labels: Record<string, { label: string }>) => choices(Object.entries(labels).map(([value, { label }]) => ({ value, label })));
/** The places and people to choose from need permission to see them. */
export const FILTERS: (FilterDef & { needs?: 'asset.view' | 'location.view' | 'people.view' })[] = [
  { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource, needs: 'asset.view' },
  { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource, needs: 'location.view' },
  { field: 'priority', label: 'Priority', icon: CircleAlert, shown: true, source: labelled(PRIORITY) },
  { field: 'status', label: 'Status', icon: Tag, shown: true, source: labelled(REQUEST_STATUS) },
  { field: 'creator', label: 'Created By', icon: User, source: personSource, needs: 'people.view' },
];
const SORTS = [{ value: 'createdAt', label: 'Created On' }];

function useGroup(status: RequestStatus, state: ListState) {
  const filter = [...state.filters, { field: 'status', op: 'in' as const, values: [status] }];
  return { group: status, ...usePages<WorkRequest>(['requests', 'list', status], '/requests', { q: state.q, filter, sort: state.sort }, 25) };
}

function Row({ request: r, active }: { request: WorkRequest; active: boolean }) {
  const keep = useKeepList();
  return (
    <li>
      <PanelRow to={keep(`/requests/${r.id}`)} active={active}>
        <IconTile icon={Import} src={r.pictures[0]?.thumbnailUrl} />
        <span className="ml-1 flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate">{r.title}</span>
          {r.location && <span className="flex items-center gap-1.5 text-[13px] text-muted"><MapPin size={12} className="shrink-0" aria-hidden /><span className="truncate">{r.location.name}</span></span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1"><RequestBadge status={r.status} /><span className="text-[13px] text-muted">#{r.number}</span></span>
      </PanelRow>
    </li>
  );
}

function Panel({ state }: { state: ListState }) {
  const keep = useKeepList();
  const atList = useMatch('/requests') !== null;
  const openId = useMatch('/requests/:id/*')?.params.id;
  const [folded, setFolded] = useRemembered<RequestStatus[]>('requests-folded', []);
  const groups = [useGroup('pending', state), useGroup('approved', state), useGroup('declined', state)];
  const failed = groups.find((g) => g.error && !g.data);
  const ready = groups.every((g) => g.data);
  const filled = groups.filter((g) => g.total > 0);
  const first = filled[0]?.items[0];
  const narrowed = !!state.q || state.filters.length > 0;
  return (
    <div className="flex h-full gap-4">
      <section aria-label="Requests" className={cx(panelClass, 'flex w-[483px] shrink-0 flex-col', listPanel(!atList))}>
        {failed ? <ErrorState error={failed.error} onRetry={() => groups.forEach((g) => void g.refetch())} /> : !ready ? <Skeleton /> : !first ? (
          <EmptyState icon={Import} title={narrowed ? 'No requests match your search and filters.' : 'No requests yet.'} />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {filled.map((g) => {
              const { label } = REQUEST_STATUS[g.group];
              const isFolded = folded.includes(g.group);
              const Arrow = isFolded ? ChevronDown : ChevronUp;
              return (
                <section key={g.group} aria-label={label}>
                  <button type="button" aria-expanded={!isFolded} onClick={() => setFolded(isFolded ? folded.filter((s) => s !== g.group) : [...folded, g.group])} className="flex h-11 w-full items-center gap-2 border-b border-line px-3 font-semibold hover:bg-hover">
                    {label} ({g.total})<Arrow size={16} className="text-primary" aria-hidden />
                  </button>
                  {!isFolded && <><ul>{g.items.map((r) => <Row key={r.id} request={r} active={r.id === openId} />)}</ul><LoadMore list={g} /></>}
                </section>
              );
            })}
          </div>
        )}
      </section>
      <section aria-label="Details" className={cx(panelClass, 'flex-1', detailPanel(!atList))}>
        {!atList && <BackToList to={keep('/requests')} label="Requests" />}
        {atList && ready && first && !groups.some((g) => g.isPlaceholderData) ? <OpenFirst to={keep(`/requests/${first.id}`)} /> : <Outlet />}
      </section>
    </div>
  );
}

function RequestsPage() {
  const { permissions } = useMe();
  const filters = FILTERS.filter((f) => !f.needs || permissions.includes(f.needs));
  const state = useListState({ key: 'requests', filters: FILTERS, sorts: SORTS, defaultSort: 'createdAt:desc', views: ['panel'] });
  const canAsk = useCan('request.create');
  // People who can approve requests create work orders instead.
  const decides = useCan('request.decide');
  const isOpen = useMatch('/requests') === null;
  return (
    <div className={cx('flex h-full flex-col gap-4 p-4', splitPage(isOpen))}>
      <div className={listSide(isOpen, 'flex flex-col gap-4 max-md:gap-3')}>
      <PageHeader title="Requests" state={state} createLabel={canAsk && !decides ? 'New Request' : undefined} createPath="/requests/create" />
      <div className="md:mt-2"><FilterBar defs={filters} state={state} savedPage="requests" /></div>
      </div>
      <div className="min-h-0 flex-1"><Panel state={state} /></div>
    </div>
  );
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<WorkRequest> key={id} editing={edit} kind={kind} id={id} icon={Import}>{(record) => (edit ? <RequestForm record={record} /> : <RequestDetail record={record} />)}</Loaded>;
}

export const requestRoutes: RouteObject = {
  path: kind.path,
  element: <RequestsPage />,
  children: [{ path: 'create', element: <RequestForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
