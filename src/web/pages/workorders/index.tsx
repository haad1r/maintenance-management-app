import { Inbox } from 'lucide-react';
import { type RouteObject, useMatch, useNavigate, useParams } from 'react-router';
import type { WorkOrder } from '@shared/contracts/workorder';
import { useCan } from '../../api';
import { cx } from '../../ui/cx';
import { Loaded } from '../../ui/detail/Detail';
import { ColumnChooser } from '../../ui/listpage/DataTable';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { PageHeader } from '../../ui/listpage/PageHeader';
import { listSide, splitPage } from '../../ui/listpage/Split';
import { useKeepList, useListParams, useListState } from '../../ui/listpage/state';
import { useRemembered } from '../../ui/remembered';
import { useTemplates } from '../templates/ChooseTemplate';
import { CalendarView } from './CalendarView';
import { FILTERS, SORTS, type TodoTab, VIEWS } from './config';
import { kind } from './status';
import { COLUMNS, TableView } from './TableView';
import { NoWork, Todo } from './Todo';
import { WorkOrderDetail } from './WorkOrderDetail';
import { WorkloadView } from './WorkloadView';
import { WorkOrderForm } from './WorkOrderForm';

function WorkOrdersPage() {
  const [params, changeParams] = useListParams();
  const tab: TodoTab = params.get('tab') === 'done' ? 'done' : 'todo';
  const state = useListState({ key: 'workorders', filters: FILTERS, sorts: SORTS, defaultSort: (view) => (view === 'table' ? 'updatedAt:desc' : tab === 'done' ? 'completedAt:desc' : 'priority:desc'), views: VIEWS.map((v) => v.value) });
  const [hidden, setHidden] = useRemembered<string[]>('columns:workorders', []);
  const canCreate = useCan('workorder.create');
  const navigate = useNavigate();
  const keep = useKeepList();
  const isOpen = useMatch(kind.path) === null;
  const templates = useTemplates((template) => void navigate(keep('/workorders/create'), { state: { template } }));
  const setTab = (next: TodoTab) =>
    changeParams((p) => {
      // Each tab has its own usual order.
      p.delete('sort');
      if (next === 'done') p.set('tab', next);
      else p.delete('tab');
    });
  return (
    <div className={cx('flex h-full flex-col gap-4 p-4', splitPage(isOpen))}>
      <div className={listSide(isOpen, 'flex flex-col gap-4 max-md:gap-3')}>
      <PageHeader title="Work Orders" views={VIEWS} state={state} createLabel={canCreate ? 'New Work Order' : undefined} createPath="/workorders/create" createMenu={templates.items} />
      <div className="md:mt-2"><FilterBar defs={FILTERS} state={state} savedPage="workorders">
        {state.view === 'table' && <ColumnChooser columns={COLUMNS} hidden={hidden} onChange={setHidden} />}
      </FilterBar></div>
      </div>
      {templates.dialog}
      <div className="min-h-0 flex-1">
        {state.view === 'table' ? <TableView state={state} hidden={hidden} empty={<NoWork state={state} text="No work orders yet." />} /> : state.view === 'calendar' ? <CalendarView state={state} /> : state.view === 'workload' ? <WorkloadView state={state} /> : <Todo tab={tab} setTab={setTab} state={state} />}
      </div>
    </div>
  );
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<WorkOrder> key={id} editing={edit} kind={kind} id={id} icon={Inbox}>{(record) => (edit ? <WorkOrderForm record={record} /> : <WorkOrderDetail record={record} />)}</Loaded>;
}

export const workOrderRoutes: RouteObject = {
  path: kind.path,
  element: <WorkOrdersPage />,
  children: [{ path: 'create', element: <WorkOrderForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
