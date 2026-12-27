import { CirclePower, Gauge, Network, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Navigate, type RouteObject, useLocation, useParams } from 'react-router';
import type { Automation } from '@shared/contracts/automation';
import { useFormat } from '../../format';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { Badge, IconTile } from '../../ui/display';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { assetSource, choices, meterSource } from '../../ui/pickers/sources';
import { AutomationDetail } from './AutomationDetail';
import { EditAutomation, NewAutomation } from './AutomationEditor';
import { automationKind, OUTCOME } from './common';

function LastRun({ run }: { run: Automation['lastRun'] }) {
  const { dateTime } = useFormat();
  return run ? <><span className={OUTCOME[run.outcome].text}>{OUTCOME[run.outcome].label}</span> {dateTime(run.at)}</> : <>Has not run yet</>;
}

const automationList: ListConfig<Automation> = {
  title: 'Automations',
  noun: 'automations',
  path: automationKind.path,
  resource: automationKind.resource,
  icon: Zap,
  create: { label: 'New Automation', needs: 'automation.create' },
  savedPage: 'automations',
  filters: [
    { field: 'enabled', label: 'Enabled', icon: CirclePower, shown: true, kind: 'one', source: choices([{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]) },
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'meter', label: 'Meter', icon: Gauge, shown: true, source: meterSource },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  row: (a) => (
    <>
      <IconTile icon={Zap} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{a.name}</span>
        <span className="truncate text-[13px] text-muted">{a.meters.map((m) => m.name).join(', ')}</span>
        <span className="truncate text-[13px] text-muted"><LastRun run={a.lastRun} /></span>
      </span>
      {!a.enabled && <span className="self-start"><Badge>Off</Badge></span>}
    </>
  ),
  columns: [
    { key: 'name', label: 'Name', width: 280, sort: 'name', render: (a) => a.name },
    { key: 'enabled', label: 'Enabled', width: 100, render: (a) => (a.enabled ? 'Yes' : 'No') },
    { key: 'meters', label: 'Meters', width: 240, render: (a) => a.meters.map((m) => m.name).join(', ') },
    { key: 'lastRun', label: 'Last Run', width: 240, render: (a) => <LastRun run={a.lastRun} /> },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (a) => <OnDay at={a.createdAt} /> },
  ],
};

const ENABLED = `?${new URLSearchParams({ filter: JSON.stringify([{ field: 'enabled', op: 'in', values: ['yes'] }]) })}`;

/** Opens with those that are on. Once there, every filter can be cleared. */
function AutomationsPage() {
  const { pathname, search } = useLocation();
  const [starting, setStarting] = useState(pathname === automationKind.path && !search);
  useEffect(() => {
    if (search) setStarting(false);
  }, [search]);
  return starting && !search ? <Navigate to={`${automationKind.path}${ENABLED}`} replace /> : <ListPage config={automationList} />;
}

function One() {
  const id = useParams().id!;
  return <Loaded<Automation> key={id} kind={automationKind} id={id} icon={Zap}>{(record) => <AutomationDetail record={record} />}</Loaded>;
}

export const automationRoutes: RouteObject[] = [
  { path: automationKind.path, element: <AutomationsPage />, children: [{ path: ':id', element: <One /> }] },
  // The editor fills the page.
  { path: `${automationKind.path}/create`, element: <NewAutomation /> },
  { path: `${automationKind.path}/:id/edit`, element: <EditAutomation /> },
];
