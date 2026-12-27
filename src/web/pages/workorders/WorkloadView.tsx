import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ChevronLeft, ChevronRight, Search, TriangleAlert, X } from 'lucide-react';
import { type DragEvent, type ReactNode, useState } from 'react';
import { Link, useMatch } from 'react-router';
import { z } from 'zod';
import { calendarDate, type WorkOrder, WORKORDER_STATUSES } from '@shared/contracts/workorder';
import type { WorkloadDay, WorkloadPage } from '@shared/contracts/workload';
import { api, ApiError, messageOf, refresh, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button, IconButton, Input } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { recordQuery, useMay } from '../../ui/detail/record';
import { ErrorState, Person, Skeleton } from '../../ui/display';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { type ListState, useKeepList, useListParams } from '../../ui/listpage/state';
import { DetailsOver } from '../../ui/listpage/TablePane';
import { LoadMore } from '../../ui/LoadMore';
import { useDebounced } from '../../ui/pickers/PickList';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, listUrl, peopleSource, personItem, personSource, type PickItem, teamItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { usePages } from '../../ui/usePages';
import { PriorityMark, STATUS } from '../../ui/workorder';
import { periodTitle, shift } from './days';
import { durationText } from './duration';
import { kind } from './status';
import { datesFor, fullness, placed, type Spot, sumOf } from './workload';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DRAG = 'text/plain';
type Change = { dueDate: string; startDate?: string; assigneeIds: string[]; teamIds?: string[] };

/** What is being dragged travels as text, because the page it lands on may have loaded again meanwhile. */
const pack = (id: string, from?: Spot) => JSON.stringify({ id, from });
const unpack = (text: string): { id: string; from?: Spot } | null => {
  try {
    return (JSON.parse(text) as { id: string; from?: Spot }) ?? null;
  } catch {
    // Something dragged in from elsewhere.
    return null;
  }
};

function Bar({ day, children }: { day: Pick<WorkloadDay, 'capacityMinutes' | 'plannedMinutes'>; children: ReactNode }) {
  const { percent, over } = fullness(day);
  return (
    <div className="flex flex-col gap-1">
      <span className={cx('flex items-center gap-1 text-[13px] font-medium tabular-nums', over ? 'text-danger' : 'text-muted')}>{over && <TriangleAlert size={13} className="shrink-0" aria-hidden />}{children}</span>
      <span aria-hidden className="h-2 overflow-hidden rounded bg-tint"><span className={cx('block h-full', over ? 'bg-danger' : 'bg-accent-fill')} style={{ width: `${percent}%` }} /></span>
    </div>
  );
}

/** "3h left", "Full", "2h over" or "Off". */
function Left({ day }: { day: WorkloadDay }) {
  const { left } = fullness(day);
  if (!day.capacityMinutes && !day.plannedMinutes) return <span className="text-[13px] text-muted">Off</span>;
  return <Bar day={day}>{left > 0 ? `${durationText(left)} left` : left ? `${durationText(-left)} over` : 'Full'}</Bar>;
}

interface CardProps {
  wo: WorkOrder;
  from?: Spot;
  /** What of it falls on this day. */
  minutes?: number;
  openId: string | undefined;
  canMove: boolean;
  onSchedule(wo: WorkOrder): void;
  children?: ReactNode;
}
function Card({ wo, from, minutes, openId, canMove, onSchedule, children }: CardProps) {
  const keep = useKeepList();
  const { icon: Icon, label, text } = STATUS[wo.status];
  const start = (e: DragEvent) => {
    e.dataTransfer.setData(DRAG, pack(wo.id, from));
    e.dataTransfer.effectAllowed = 'move';
  };
  return (
    <li className={cx('flex items-start rounded border border-line', wo.id === openId ? 'bg-tint' : 'bg-white')}>
      <Link to={keep(`/workorders/${wo.id}`)} title={wo.title} draggable={canMove} onDragStart={canMove ? start : (e) => e.preventDefault()} className="flex min-w-0 flex-1 flex-col gap-0.5 rounded px-2 py-1.5 hover:bg-hover">
        <span className="flex min-w-0 items-center gap-1.5"><span role="img" aria-label={label} className={text}><Icon size={13} aria-hidden /></span><span className="min-w-0 flex-1 truncate">{wo.title}</span><PriorityMark priority={wo.priority} /></span>
        <span className="truncate text-[12px] text-muted">{wo.estimatedMinutes === null ? 'No estimate' : durationText(minutes ?? wo.estimatedMinutes)}{children}</span>
      </Link>
      {canMove && <IconButton label={`Schedule ${wo.title}`} title="Schedule…" className="size-7 shrink-0 text-muted" onClick={() => onSchedule(wo)}><CalendarClock size={14} aria-hidden /></IconButton>}
    </li>
  );
}

/** Where work can be dropped. */
function DayCell({ label, onDrop, children }: { label: string; onDrop(text: string): void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <td aria-label={label} className={cx('border-l border-line p-2 align-top', over && 'bg-tint')}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop(e.dataTransfer.getData(DRAG));
      }}>
      {children}
    </td>
  );
}

const scheduleSchema = z.object({ dueDate: calendarDate, assigneeIds: z.array(z.string()), teamIds: z.array(z.string()) });

/** Does what dragging does, for the keyboard and for days that are not on the screen. */
function ScheduleDialog({ wo, save, onClose }: { wo: WorkOrder; save(wo: WorkOrder, change: Change): Promise<void>; onClose(): void }) {
  const form = useDialogForm({
    start: { due: wo.dueDate ?? '', people: [...wo.assignees.map(personItem), ...wo.teams.map(teamItem)] as PickItem[] },
    toInput: ({ due, people }) => ({ dueDate: due, assigneeIds: idsOf(people.filter((p) => p.kind !== 'team')), teamIds: idsOf(people.filter((p) => p.kind === 'team')) }),
    schema: scheduleSchema,
    send: ({ dueDate, ...people }) => save(wo, { ...datesFor(wo, dueDate), ...people }),
    onDone: onClose,
  });
  const { values: v, errors: e, set } = form;
  return (
    <FormDialog title="Schedule Work Order" description={wo.title} form={form} onClose={onClose}>
      <Input type="date" label="Due Date" required max="9999-12-31" value={v.due} onChange={(x) => set('due', x)} error={e.dueDate} />
      <RecordPicker label="Assigned To" source={peopleSource} multiple value={v.people} onChange={(x) => set('people', x)} error={e.assigneeIds ?? e.teamIds} />
    </FormDialog>
  );
}

function Unscheduled({ state, openId, canMove, onSchedule, onClose }: { state: ListState; openId: string | undefined; canMove(wo: WorkOrder): boolean; onSchedule(wo: WorkOrder): void; onClose(): void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const list = usePages<WorkOrder>(['workorders', 'unscheduled'], '/workorders/unscheduled', { q: q || state.q, filter: state.filters }, 50);
  const why = (wo: WorkOrder) => [!wo.dueDate ? 'No due date' : wo.overdue ? 'Overdue' : '', !wo.assignees.length && 'No one assigned'].filter(Boolean).join(', ');
  return (
    <section aria-label="Unscheduled Work Orders" className="flex w-[300px] shrink-0 flex-col max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-auto gap-3 rounded border border-line bg-white p-4">
      <div className="flex items-center justify-between"><h2 className="font-semibold">Unscheduled Work Orders</h2><IconButton label="Close unscheduled work orders" onClick={onClose}><X size={16} aria-hidden /></IconButton></div>
      <p className="text-[13px] text-muted">Not done, and late or without a day or a person. <span className="max-md:hidden">Drag one to someone’s day, or use its schedule button.</span><span className="md:hidden">Use the button beside one to give it a day and a person.</span></p>
      <label className="flex h-9 items-center gap-2 rounded border border-line px-3 focus-within:border-primary">
        <Search size={15} aria-hidden /><input type="search" aria-label="Search unscheduled work" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} className="w-full min-w-0 outline-none placeholder:text-faint" />
      </label>
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : !list.data ? <Skeleton rows={3} /> : !list.items.length ? <p className="py-4 text-center text-muted">{q || state.q || state.filters.length ? 'Nothing matches.' : 'Everything has a day and a person.'}</p> : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="flex flex-col gap-1.5">{list.items.map((wo) => <Card key={wo.id} wo={wo} openId={openId} canMove={canMove(wo)} onSchedule={onSchedule}>{` · ${why(wo)}`}</Card>)}</ul>
          <LoadMore list={list} />
        </div>
      )}
    </section>
  );
}

const boxClass = 'rounded border border-line bg-white';

export function WorkloadView({ state }: { state: ListState }) {
  const { today, day } = useFormat();
  const may = useMay();
  const toast = useToast();
  const client = useQueryClient();
  const seesPeople = useCan('people.view');
  const [params, changeParams] = useListParams();
  const openId = useMatch('/workorders/:id/*')?.params.id;
  const [listed, setListed] = useState(false);
  const [scheduling, setScheduling] = useState<WorkOrder | null>(null);
  const [saving, setSaving] = useState(false);

  const now = today();
  const wanted = calendarDate.safeParse(params.get('on'));
  const on = wanted.success ? wanted.data : now;
  const only = params.get('people') ?? '';
  const go = (name: 'on' | 'people', value: string) => changeParams((p) => (value ? p.set(name, value) : p.delete(name)));
  const [chosen, setChosen] = useState<PickItem[]>([]);

  const query = { q: state.q, filter: state.filters };
  const { data, error, refetch } = useQuery({
    queryKey: ['workorders', 'workload', on, only, query],
    queryFn: () => api<WorkloadPage>(listUrl('/workorders/workload', query, { on, ...(only ? { people: only } : {}) })),
    placeholderData: keepPreviousData,
  });
  // A link can name people who were not chosen here.
  const shownPeople = only ? only.split(',').map((id) => chosen.find((c) => c.id === id) ?? data?.people.filter((p) => p.person.id === id).map((p) => personItem(p.person))[0] ?? { id, name: 'Someone', kind: 'person' as const }) : [];

  const canMove = (wo: WorkOrder) => may('workorder', 'edit', wo);
  const save = async (wo: WorkOrder, change: Change) => {
    try {
      const saved = await api<WorkOrder>(`/workorders/${wo.id}`, { method: 'PATCH', body: { version: wo.version, ...change } });
      client.setQueryData(recordQuery(kind, wo.id).queryKey, saved);
    } finally {
      await refresh(client, 'workorder');
    }
  };
  const drop = async (text: string, to: Spot) => {
    const dragged = unpack(text);
    const from = dragged?.from;
    if (!dragged?.id || saving || (from?.date === to.date && from.personId === to.personId)) return;
    const known = [...(data?.work ?? []), ...client.getQueriesData<{ pages: { items: WorkOrder[] }[] }>({ queryKey: ['workorders', 'unscheduled'] }).flatMap(([, d]) => d?.pages.flatMap((p) => p.items) ?? [])];
    const wo = known.find((w) => w.id === dragged.id);
    if (!wo || !canMove(wo)) return;
    setSaving(true);
    try {
      await save(wo, placed(wo, to, from));
    } catch (err) {
      const [reason] = err instanceof ApiError ? Object.values(err.fields) : [];
      toast(reason ?? messageOf(err), 'error');
    }
    setSaving(false);
  };

  const work = new Map(data?.work.map((wo) => [wo.id, wo]));
  const dates = data?.people[0]?.days.map((d) => d.date) ?? [];
  const perDay = dates.map((_, i) => sumOf(data!.people.map((p) => p.days[i]!)));
  const all = sumOf(data?.people.flatMap((p) => p.days) ?? []);
  const head = 'border-b border-line p-2 text-left font-medium';
  const dayHead = (date: string, i: number) => <span className={cx('flex justify-between', date === now && 'text-accent')} aria-current={date === now ? 'date' : undefined}><span>{DAYS[i]}</span><span><span aria-hidden>{date.slice(8)}</span><span className="sr-only">{day(date)}</span></span></span>;
  return (
    <DetailsOver path={kind.path}>
      <div className="flex h-full gap-4">
        <section aria-label="Workload" aria-busy={!data || saving} className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="w-80 max-md:w-full max-md:empty:hidden">{seesPeople && <RecordPicker label="Users" hideLabel multiple placeholder="All users" source={personSource} value={shownPeople} onChange={(list) => {
              setChosen(list);
              go('people', idsOf(list).join(','));
            }} />}</div>
            <div className="flex items-center gap-2 max-md:w-full max-md:flex-wrap">
              <h2 aria-live="polite" className="text-base font-medium">{periodTitle(on, 'week')}</h2>
              <IconButton label="Previous week" className="text-accent" onClick={() => go('on', shift(on, 'week', -1))}><ChevronLeft size={20} aria-hidden /></IconButton>
              <IconButton label="Next week" className="text-accent" onClick={() => go('on', shift(on, 'week', 1))}><ChevronRight size={20} aria-hidden /></IconButton>
              <Button variant="outline" size="sm" onClick={() => go('on', '')}>This Week</Button>
            </div>
          </div>
          {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : (
            <>
              {data.total > data.work.length && <p role="status" className="text-danger">Counting {data.work.length} of {data.total} work orders. Choose users or add a filter to count the rest.</p>}
              <div className={cx(boxClass, 'grid grid-cols-[220px_1fr] items-center gap-6 p-4 max-md:grid-cols-1 max-md:gap-4')}>
                <div><h3 className="font-semibold">Total Resource Capacity</h3><p className="text-muted tabular-nums"><span className="font-semibold text-ink">{durationText(all.plannedMinutes)}</span> of {durationText(all.capacityMinutes)} planned</p></div>
                <ul className="grid grid-cols-7 gap-3 max-md:grid-cols-2">{perDay.map((sum, i) => <li key={dates[i]}><Bar day={sum}><span className="flex flex-1 justify-between"><span>{DAYS[i]}</span><span>{sum.capacityMinutes ? `${Math.round((sum.plannedMinutes / sum.capacityMinutes) * 100)}%` : sum.plannedMinutes ? durationText(sum.plannedMinutes) : 'Off'}</span></span></Bar></li>)}</ul>
              </div>
              <div className="grid grid-cols-[1fr_1fr] gap-4 max-md:grid-cols-1">
                <div className={cx(boxClass, 'flex items-center justify-between gap-4 p-4')}>
                  <div><h3 className="font-semibold">Unscheduled Work Orders</h3><p className="text-muted">{data.unscheduled === 0 ? 'Everything has a day and a person.' : `${data.unscheduled} ${data.unscheduled === 1 ? 'needs' : 'need'} a day, a person or a new date.`}</p></div>
                  <Button variant="outline" size="sm" aria-expanded={listed} onClick={() => setListed(!listed)}>{listed ? 'Hide' : 'Review'}</Button>
                </div>
                <dl className={cx(boxClass, 'flex items-center justify-around gap-4 p-4 max-md:grid max-md:grid-cols-2')}>
                  {WORKORDER_STATUSES.map((s) => {
                    const { icon: Icon, label, text } = STATUS[s];
                    return <div key={s} className="flex flex-col gap-1"><dt className="text-[13px] text-muted">{label}</dt><dd className="flex items-center gap-1.5 font-semibold tabular-nums"><Icon size={15} className={text} aria-hidden />{data.counts[s]}</dd></div>;
                  })}
                </dl>
              </div>
              {!data.people.length ? <p className="py-8 text-center text-muted">No one here is shown in the workload. An administrator can change that on a user’s page.</p> : (
                <div className={cx(boxClass, 'overflow-x-auto max-md:shrink-0')} tabIndex={0} role="region" aria-label="Users Capacity">
                  <table aria-label="Users Capacity" className="w-full min-w-[1180px] max-md:min-w-[1110px] table-fixed border-collapse">
                    <thead><tr><th scope="col" className={cx(head, 'w-[200px] px-4 font-semibold max-md:sticky max-md:left-0 max-md:z-10 max-md:w-[130px] max-md:bg-white max-md:px-2')}>Users Capacity</th>{dates.map((date, i) => <th key={date} scope="col" className={cx(head, 'border-l')}>{dayHead(date, i)}</th>)}</tr></thead>
                    <tbody>
                      {data.people.map(({ person, days }) => {
                        const sum = sumOf(days);
                        return (
                          <tr key={person.id} className="border-b border-line last:border-b-0">
                            <th scope="row" className="p-4 text-left align-top font-normal max-md:sticky max-md:left-0 max-md:z-10 max-md:bg-white max-md:px-2"><Person person={person} size={32} /><span className="block pt-1 text-[13px] text-muted tabular-nums">{durationText(sum.plannedMinutes)} of {durationText(sum.capacityMinutes)}</span></th>
                            {days.map((d) => (
                              <DayCell key={d.date} label={`${person.name}, ${day(d.date)}`} onDrop={(text) => void drop(text, { date: d.date, personId: person.id })}>
                                <div className="flex flex-col gap-2">
                                  <Left day={d} />
                                  {d.work.length > 0 && <ul className="flex flex-col gap-1">{d.work.map((w) => <Card key={w.id} wo={work.get(w.id)!} minutes={w.minutes} from={{ date: d.date, personId: person.id }} openId={openId} canMove={canMove(work.get(w.id)!)} onSchedule={setScheduling} />)}</ul>}
                                </div>
                              </DayCell>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
        {listed && <Unscheduled state={state} openId={openId} canMove={canMove} onSchedule={setScheduling} onClose={() => setListed(false)} />}
      </div>
      {scheduling && <ScheduleDialog wo={scheduling} save={save} onClose={() => setScheduling(null)} />}
    </DetailsOver>
  );
}
