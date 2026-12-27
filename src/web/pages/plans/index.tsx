import { CirclePower, MapPin, Network } from 'lucide-react';
import { type RouteObject, useParams } from 'react-router';
import type { Plan } from '@shared/contracts/plan';
import { useFormat } from '../../format';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { Badge, IconTile } from '../../ui/display';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { assetSource, choices, locationSource } from '../../ui/pickers/sources';
import { PlanIcon, placeOf, planKind } from './common';
import { PlanDetail } from './PlanDetail';
import { PlanForm } from './PlanForm';

const places = (p: Plan) => p.targets.flatMap((t) => placeOf(t)?.name ?? []).join(', ');

function Next({ plan }: { plan: Plan }) {
  const { day } = useFormat();
  const [next] = plan.upcoming;
  return <>{!plan.active ? 'Paused' : next ? day(next.date) : plan.usage.length > 0 ? 'By usage' : 'None'}</>;
}

const planList: ListConfig<Plan> = {
  title: 'Maintenance Plans',
  noun: 'maintenance plans',
  path: planKind.path,
  resource: planKind.resource,
  icon: PlanIcon,
  create: { label: 'New Maintenance Plan', needs: 'plan.create' },
  savedPage: 'plans',
  filters: [
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
    { field: 'active', label: 'Active', icon: CirclePower, shown: true, kind: 'one', source: choices([{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]) },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  row: (p) => (
    <>
      <IconTile icon={PlanIcon} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{p.name}</span>
        <span className="truncate text-[13px] text-muted">{places(p)}</span>
        {p.active && <span className="truncate text-[13px] text-muted">Next: <Next plan={p} /></span>}
      </span>
      {!p.active && <span className="self-start"><Badge>Paused</Badge></span>}
    </>
  ),
  columns: [
    { key: 'name', label: 'Name', width: 280, sort: 'name', render: (p) => p.name },
    { key: 'targets', label: 'Assets and Locations', width: 280, render: places },
    { key: 'next', label: 'Next', width: 120, render: (p) => <Next plan={p} /> },
    { key: 'openWork', label: 'Open Work Orders', width: 150, render: (p) => p.openWork },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (p) => <OnDay at={p.createdAt} /> },
  ],
};

function One({ editing = false }: { editing?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Plan> key={id} kind={planKind} id={id} icon={PlanIcon} editing={editing}>{(record) => (editing ? <PlanForm record={record} /> : <PlanDetail record={record} />)}</Loaded>;
}

export const planRoutes: RouteObject = {
  path: planKind.path,
  element: <ListPage config={planList} />,
  children: [
    { path: 'create', element: <PlanForm /> },
    { path: ':id', element: <One /> },
    { path: ':id/edit', element: <One editing /> },
  ],
};
