import { Inbox } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { describe } from '@shared/recurrence';
import type { WorkOrder } from '@shared/contracts/workorder';
import { useMe } from '../../api';
import { useFormat } from '../../format';
import { cx } from '../../ui/cx';
import { OnDay } from '../../ui/detail/Detail';
import { IconTile, Person } from '../../ui/display';
import type { Column } from '../../ui/listpage/DataTable';
import type { ListState } from '../../ui/listpage/state';
import { TablePane } from '../../ui/listpage/TablePane';
import { PriorityBadge, TitleMarks, WORK_TYPE } from '../../ui/workorder';
import { AssetStatusBadge, CRITICALITY } from '../assets/status';
import { BulkBar } from './BulkBar';
import { AVAILABILITY } from './config';
import { kind, StatusCell } from './status';

function DueDate({ wo }: { wo: WorkOrder }) {
  const { day, time } = useFormat();
  if (!wo.dueDate) return '—';
  return <span className={cx(wo.overdue && 'text-danger')}>{day(wo.dueDate)}{wo.dueTime && `, ${time(wo.dueTime)}`}{wo.overdue && ' (overdue)'}</span>;
}

const names = (list: { name: string }[]) => list.map((i) => i.name).join(', ');

export const COLUMNS: Column<WorkOrder>[] = [
  {
    key: 'title', label: 'Title', sort: 'title', render: (w) => (
      <>
        <IconTile icon={Inbox} src={w.pictures[0]?.thumbnailUrl} size={32} />
        <TitleMarks wo={w} />
        {w.unread && <span className="size-1.5 shrink-0 rounded-full bg-accent"><span className="sr-only">Unread</span></span>}
        <span className={cx('max-w-72 truncate', w.unread && 'font-bold')}>{w.title}</span>
      </>
    ),
  },
  { key: 'number', label: 'ID', sort: 'number', width: 90, render: (w) => <span className="text-muted">#{w.number}</span> },
  { key: 'status', label: 'Status', sort: 'status', width: 200, render: (w) => <StatusCell wo={w} /> },
  { key: 'priority', label: 'Priority', sort: 'priority', render: (w) => w.priority !== 'none' && <PriorityBadge priority={w.priority} /> },
  { key: 'workType', label: 'Work Type', render: (w) => WORK_TYPE[w.workType] },
  { key: 'assigned', label: 'Assigned To', width: 220, render: (w) => (w.assignees.length === 1 && !w.teams.length ? <Person person={w.assignees[0]!} /> : names([...w.assignees, ...w.teams])) },
  { key: 'categories', label: 'Categories', width: 200, render: (w) => names(w.categories) },
  { key: 'asset', label: 'Asset', width: 200, render: (w) => w.asset?.name },
  { key: 'assetStatus', label: 'Asset Status', render: (w) => w.asset && <AssetStatusBadge status={{ status: w.asset.status, downtimeType: null, reason: null }} /> },
  { key: 'criticality', label: 'Criticality', render: (w) => w.asset?.criticality && CRITICALITY[w.asset.criticality] },
  { key: 'location', label: 'Location', width: 200, render: (w) => w.location?.name },
  { key: 'createdBy', label: 'Created By', width: 200, render: (w) => w.createdBy && <Person person={w.createdBy} /> },
  { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (w) => <OnDay at={w.createdAt} /> },
  { key: 'updatedAt', label: 'Updated On', sort: 'updatedAt', render: (w) => <OnDay at={w.updatedAt} /> },
  { key: 'dueDate', label: 'Due Date', sort: 'dueDate', width: 220, render: (w) => <DueDate wo={w} /> },
  { key: 'recurrence', label: 'Recurrence', width: 220, render: (w) => w.recurrence && describe(w.recurrence) },
  { key: 'procedure', label: 'Procedure', width: 220, render: (w) => w.procedure?.name },
  { key: 'parts', label: 'Parts', width: 220, render: (w) => names(w.parts.map((p) => p.part)) },
  { key: 'partAvailability', label: 'Part Availability', width: 160, render: (w) => w.partsAvailable !== null && w.status !== 'done' && AVAILABILITY[w.partsAvailable ? 'available' : 'missing'] },
];

export function TableView({ state, hidden, empty }: { state: ListState; hidden: string[]; empty: ReactNode }) {
  const { permissions } = useMe();
  const canChange = permissions.some((p) => p === 'workorder.change_status' || /^workorder\.(edit|delete)_/.test(p));
  const [ids, setIds] = useState<string[]>([]);
  // Rows that a new search hides must not be changed by surprise.
  const looking = JSON.stringify([state.q, state.filters]);
  useEffect(() => setIds([]), [looking]);
  return (
    <TablePane<WorkOrder> noun="work orders" path={kind.path} resource={kind.resource} state={state} columns={COLUMNS} hidden={hidden} empty={empty}
      selection={canChange ? { ids, onChange: setIds } : undefined} bar={ids.length ? <BulkBar ids={ids} onChange={setIds} /> : undefined} />
  );
}
