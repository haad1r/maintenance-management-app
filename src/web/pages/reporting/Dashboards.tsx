import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, EllipsisVertical, LayoutDashboard, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { createDashboard, type Dashboard as DashboardData, type DashboardCard, type DashboardRow } from '@shared/contracts/dashboard';
import { type Range, SPLITS } from '@shared/reports';
import { api, messageOf } from '../../api';
import { useFormat } from '../../format';
import { Button, Checkbox, IconButton, Input } from '../../ui/controls';
import { Badge, EmptyState, ErrorState, Person, Skeleton } from '../../ui/display';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { Dialog, Menu } from '../../ui/overlays';
import { useToast } from '../../ui/toast';
import { useDashboards } from './AddToDashboard';
import { BuildReport } from './BuildReport';
import { CardView, cardSearch, useRangeName } from './CardView';
import { Card, ExportMenu, ReportPage } from './common';
import { RangePicker } from './RangePicker';
import { type SortColumn, SortTable } from './ReportView';
import { useExportAll } from './state';

/** A new one, or the name and readers of an existing one. */
function DashboardDialog({ dashboard, onClose }: { dashboard?: DashboardRow | undefined; onClose(): void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const form = useDialogForm({
    start: { title: dashboard?.title ?? '', shared: dashboard?.shared ?? false },
    toInput: (v) => v,
    schema: createDashboard,
    send: async ({ title, shared }) => {
      const d = await (dashboard ? api<DashboardData>(`/dashboards/${dashboard.id}`, { method: 'PATCH', body: { version: dashboard.version, title, shared } }) : api<DashboardData>('/dashboards', { body: { title, shared } }));
      await client.invalidateQueries({ queryKey: ['dashboards'] });
      if (!dashboard) void navigate(`/reporting/dashboards/${d.id}`);
    },
    onDone: onClose,
  });
  return (
    <FormDialog title={dashboard ? 'Edit Dashboard' : 'New Dashboard'} action={dashboard ? 'Save' : 'Create'} form={form} onClose={onClose}>
      <Input label="Title" value={form.values.title} onChange={(x) => form.set('title', x)} error={form.errors.title} />
      <Checkbox label="Everyone here can look at it" checked={form.values.shared} onChange={(x) => form.set('shared', x)} />
    </FormDialog>
  );
}

function DeleteDashboard({ dashboard, onClose }: { dashboard: DashboardRow; onClose(): void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const remove = async () => {
    setPending(true);
    try {
      await api(`/dashboards/${dashboard.id}`, { method: 'DELETE' });
      await navigate('/reporting/dashboards', { replace: true });
      client.removeQueries({ queryKey: ['dashboards', 'one', dashboard.id] });
      await client.invalidateQueries({ queryKey: ['dashboards', 'list'] });
      onClose();
    } catch (err) {
      toast(messageOf(err), 'error');
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`Delete ${dashboard.title}?`} description={dashboard.shared ? 'It disappears for everyone. The records it reports on stay.' : 'The records it reports on stay.'} footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button variant="danger" pending={pending} onClick={() => void remove()}>Delete</Button>
      </>
    } />
  );
}

type Open = { what: 'edit' | 'delete'; dashboard: DashboardRow } | { what: 'new' } | null;
const Dialogs = ({ open, onClose }: { open: Open; onClose(): void }) =>
  open && (open.what === 'delete' ? <DeleteDashboard dashboard={open.dashboard} onClose={onClose} /> : <DashboardDialog dashboard={open.what === 'edit' ? open.dashboard : undefined} onClose={onClose} />);

const menuOf = (d: DashboardRow, open: (o: Open) => void) => [
  ...(d.mayEdit ? [{ label: 'Edit', onSelect: () => open({ what: 'edit', dashboard: d }) }] : []),
  ...(d.mayDelete ? [{ label: 'Delete', danger: true, onSelect: () => open({ what: 'delete', dashboard: d }) }] : []),
];
const Actions = ({ dashboard: d, onOpen }: { dashboard: DashboardRow; onOpen(o: Open): void }) =>
  d.mayDelete && <Menu label={`Actions for ${d.title}`} items={menuOf(d, onOpen)} trigger={<IconButton label={`Actions for ${d.title}`}><EllipsisVertical size={17} aria-hidden /></IconButton>} />;

export function Dashboards() {
  const { data, error, refetch } = useDashboards();
  const { dayOf, dateTime } = useFormat();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Open>(null);
  const items = data?.items.filter((d) => d.title.toLowerCase().includes(q.trim().toLowerCase())) ?? [];
  const at = (i: number) => items[i]!;
  const columns: SortColumn[] = [
    { key: 'title', label: 'Title', value: (i) => at(i).title.toLowerCase(), show: (i) => <span className="flex items-center gap-2"><Link to={`/reporting/dashboards/${at(i).id}`} className="text-primary wrap-anywhere hover:underline">{at(i).title}</Link>{at(i).shared && <Badge>Shared</Badge>}</span> },
    { key: 'by', label: 'Created By', value: (i) => at(i).createdBy?.name.toLowerCase() ?? null, show: (i) => (at(i).createdBy ? <Person person={at(i).createdBy!} /> : '—') },
    { key: 'on', label: 'Created On', value: (i) => new Date(at(i).createdAt).getTime(), show: (i) => dayOf(at(i).createdAt) },
    { key: 'seen', label: 'Last Viewed', value: (i) => (at(i).lastViewedAt ? new Date(at(i).lastViewedAt!).getTime() : null), show: (i) => (at(i).lastViewedAt ? dateTime(at(i).lastViewedAt!) : '—') },
    { key: 'changes', label: 'Changes', show: (i) => <Actions dashboard={at(i)} onOpen={setOpen} /> },
  ];
  return (
    <ReportPage title="Dashboards" action={<><Button variant="outline" icon={<Plus size={17} aria-hidden />} onClick={() => setOpen({ what: 'new' })}>New Dashboard</Button><BuildReport /></>} beside={
      <span className="relative max-md:w-full"><Search size={16} className="absolute top-3 left-3 text-muted" aria-hidden /><input type="search" aria-label="Search Dashboards" placeholder="Search Dashboards" value={q} onChange={(e) => setQ(e.target.value)} className="h-10 w-72 max-md:w-full rounded border border-line pl-9" /></span>
    }>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : items.length ? <div className="rounded border border-line bg-white"><SortTable label="Dashboards" columns={columns} keys={items.map((d) => d.id)} /></div> : (
        <EmptyState icon={LayoutDashboard} title={q ? 'No dashboards found' : 'A dashboard keeps the reports you look at often on one page. Build a report, or add one from the Work Orders page.'} />
      )}
      <Dialogs open={open} onClose={() => setOpen(null)} />
    </ReportPage>
  );
}

function Cards({ dashboard: d, range }: { dashboard: DashboardData; range: Range | null }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const rangeName = useRangeName();
  const [pending, setPending] = useState(false);
  const save = async (cards: DashboardCard[]) => {
    setPending(true);
    try {
      client.setQueryData(['dashboards', 'one', d.id], await api<DashboardData>(`/dashboards/${d.id}`, { method: 'PATCH', body: { version: d.version, cards } }));
    } catch (err) {
      toast(messageOf(err), 'error');
      await client.invalidateQueries({ queryKey: ['dashboards', 'one', d.id] });
    }
    setPending(false);
  };
  const moved = (from: number, to: number) => {
    const cards = [...d.cards];
    cards.splice(to, 0, ...cards.splice(from, 1));
    return cards;
  };
  return (
    <div className="grid grid-cols-2 items-start gap-4 max-md:grid-cols-1 print:block print:space-y-4">
      {d.cards.map((c, i) => (
        <Card key={c.id} title={<>{c.title}<span className="block text-[13px] font-normal text-muted">{rangeName(range ?? c.range)}{c.by !== 'time' && `, by ${SPLITS[c.by]}`}{c.filter.length > 0 && `, ${c.filter.length} ${c.filter.length === 1 ? 'filter' : 'filters'}`}</span></>}
          action={d.mayEdit && (
            <Menu label={`Actions for ${c.title}`} trigger={<IconButton label={`Actions for ${c.title}`} disabled={pending}><EllipsisVertical size={17} aria-hidden /></IconButton>} items={[
              { label: 'Edit', onSelect: () => void navigate(`/reporting/build?${cardSearch(c)}&dashboard=${d.id}&card=${c.id}`) },
              ...(i > 0 ? [{ label: 'Move Up', onSelect: () => void save(moved(i, i - 1)) }] : []),
              ...(i < d.cards.length - 1 ? [{ label: 'Move Down', onSelect: () => void save(moved(i, i + 1)) }] : []),
              { label: 'Remove', danger: true, onSelect: () => void save(d.cards.filter((x) => x.id !== c.id)) },
            ]} />
          )}>
          <CardView card={c} range={range ?? c.range} />
        </Card>
      ))}
    </div>
  );
}

export function Dashboard() {
  const id = useParams().id!;
  const { data: d, error, refetch } = useQuery({ queryKey: ['dashboards', 'one', id], queryFn: () => api<DashboardData>(`/dashboards/${id}`) });
  const [open, setOpen] = useState<Open>(null);
  // For all reports at once, until the page is left.
  const [range, setRange] = useState<Range | null>(null);
  const all = useExportAll(d?.title ?? '', (d?.cards ?? []).map((c) => ({ ...c, range: range ?? c.range })));
  if (!d) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
  return (
    <ReportPage title={d.title} action={<>{d.cards.length > 0 && <ExportMenu {...all} />}<BuildReport /><Actions dashboard={d} onOpen={setOpen} /></>} filters={
      <div className="flex items-center gap-4 max-md:flex-wrap max-md:gap-3">
        <Link to="/reporting/dashboards" className="flex items-center gap-1 text-primary"><ChevronLeft size={16} aria-hidden />Dashboards</Link>
        {d.cards.length > 0 && (range ? (
          <><RangePicker value={range} onChange={setRange} /><Button variant="text" size="sm" onClick={() => setRange(null)}>Use Each Report’s Own Dates</Button></>
        ) : <Button variant="outline" size="sm" onClick={() => setRange(d.cards[0]!.range)}>Choose Dates for All</Button>)}
        {!d.mayEdit && d.createdBy && <span className="ml-auto text-muted">Made by {d.createdBy.name}</span>}
      </div>
    }>
      {d.cards.length ? <Cards dashboard={d} range={range} /> : <EmptyState icon={LayoutDashboard} title="Nothing is on this dashboard yet. Build a report, or add one from the Work Orders page." />}
      <Dialogs open={open} onClose={() => setOpen(null)} />
    </ReportPage>
  );
}
