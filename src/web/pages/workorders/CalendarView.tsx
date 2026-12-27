import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { type DragEvent, useEffect, useState } from 'react';
import { Link, useMatch } from 'react-router';
import { calendarDate, type CalendarPage, type FutureWorkOrder, type WorkOrder } from '@shared/contracts/workorder';
import { api, ApiError, messageOf, refresh } from '../../api';
import { useFormat } from '../../format';
import { IconButton, RadioGroup } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { recordQuery, useMay } from '../../ui/detail/record';
import { ErrorState } from '../../ui/display';
import { type ListState, useKeepList, useListParams } from '../../ui/listpage/state';
import { DetailsOver } from '../../ui/listpage/TablePane';
import { Popover } from '../../ui/overlays';
import { listUrl } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { usePhone } from '../../ui/usePhone';
import { PriorityMark, STATUS } from '../../ui/workorder';
import { daysOf, type Period, periodTitle, shift } from './days';
import { kind } from './status';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DRAG = 'text/plain';
const HEAD = 26;
const LINE = 27;

const placeOf = (wo: WorkOrder) => wo.dueDate ?? wo.startDate;

/** How many lines fit under a day's number. */
function useLines(weeks: number) {
  const [grid, setGrid] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!grid) return;
    const watcher = new ResizeObserver(([e]) => setHeight(e!.contentRect.height));
    watcher.observe(grid);
    return () => watcher.disconnect();
  }, [grid]);
  return [setGrid, height === null ? 3 : Math.max(1, Math.floor((height / weeks - HEAD) / LINE))] as const;
}

function Item({ wo, active, canMove }: { wo: WorkOrder; active: boolean; canMove: boolean }) {
  const keep = useKeepList();
  const { icon: Icon, label, text } = STATUS[wo.status];
  const start = (e: DragEvent) => {
    e.dataTransfer.setData(DRAG, wo.id);
    e.dataTransfer.effectAllowed = 'move';
  };
  return (
    <Link to={keep(`/workorders/${wo.id}`)} title={wo.title} draggable={canMove} onDragStart={canMove ? start : (e) => e.preventDefault()} aria-current={active ? 'true' : undefined}
      className={cx('flex h-6 items-center gap-1.5 rounded px-1.5 hover:bg-hover', active ? 'bg-tint' : 'bg-white')}>
      <span role="img" aria-label={label} className={text}><Icon size={13} aria-hidden /></span>
      <span className={cx('min-w-0 flex-1 truncate', wo.unread && 'font-bold')}>{wo.title}</span>
      <PriorityMark priority={wo.priority} />
    </Link>
  );
}

/** A repeat that will be created later. It leads to the one that is open now. */
function FutureItem({ repeat }: { repeat: FutureWorkOrder }) {
  const keep = useKeepList();
  return (
    <Link to={keep(`/workorders/${repeat.id}`)} title={`${repeat.title}. Created when #${repeat.number} is done.`} draggable={false} className="flex h-6 items-center gap-1.5 rounded bg-canvas px-1.5 text-muted hover:bg-hover">
      <Lock size={12} className="shrink-0" aria-hidden /><span className="sr-only">Future repeat </span>
      <span className="min-w-0 flex-1 truncate">{repeat.title}</span>
      <PriorityMark priority={repeat.priority} />
    </Link>
  );
}

interface DayProps {
  date: string;
  faded: boolean;
  isToday: boolean;
  items: WorkOrder[];
  future: FutureWorkOrder[];
  lines: number;
  openId: string | undefined;
  canMove(wo: WorkOrder): boolean;
  onDrop(id: string): void;
}
function Day({ date, faded, isToday, items, future, lines, openId, canMove, onDrop }: DayProps) {
  const { day } = useFormat();
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  const all = [
    ...items.map((wo) => <li key={wo.id}><Item wo={wo} active={wo.id === openId} canMove={canMove(wo)} /></li>),
    ...future.map((f) => <li key={`next-${f.id}`}><FutureItem repeat={f} /></li>),
  ];
  const shown = all.length <= lines ? all : all.slice(0, Math.max(0, lines - 1));
  return (
    <div role="gridcell" aria-current={isToday ? 'date' : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const id = e.dataTransfer.getData(DRAG);
        if (id) onDrop(id);
      }}
      className={cx('relative flex min-h-0 min-w-0 flex-col overflow-hidden border-r border-b border-line', faded && 'bg-canvas', over && 'bg-tint')}>
      <span className={cx('self-end px-1.5 leading-[22px] font-medium', isToday ? 'rounded-bl bg-accent-fill text-white' : faded ? 'text-faint' : 'text-muted')}><span aria-hidden>{date.slice(8)}</span><span className="sr-only">{day(date)}</span></span>
      <ul className="flex min-h-0 flex-col gap-[3px] overflow-y-auto px-1.5 pt-0.5">{shown}</ul>
      {all.length > shown.length && (
        <Popover label={day(date)} open={open} onOpenChange={setOpen} trigger={<button type="button" className="h-6 font-medium text-accent hover:underline">{all.length - shown.length} more</button>}>
          <h3 className="px-3 pt-3 pb-1 font-semibold">{day(date)}</h3>
          <ul className="flex flex-col gap-[3px] overflow-y-auto p-2" onClick={() => setOpen(false)}>{all}</ul>
        </Popover>
      )}
    </div>
  );
}

/** A month that fits a phone: a mark for each thing, and below it what is on the chosen day. */
function PhoneDays({ rows, month, on, now, openId, itemsOn, futureOn, onChoose }: { rows: string[][]; /** Other months' days are fainter. */ month: string | null; on: string; now: string; openId: string | undefined; itemsOn(date: string): WorkOrder[]; futureOn(date: string): FutureWorkOrder[]; onChoose(date: string): void }) {
  const { day } = useFormat();
  const chosen = [...itemsOn(on).map((wo) => <li key={wo.id}><Item wo={wo} active={wo.id === openId} canMove={false} /></li>), ...futureOn(on).map((f) => <li key={`next-${f.id}`}><FutureItem repeat={f} /></li>)];
  return (
    <>
      <div className="shrink-0">
        <div aria-hidden className="grid h-8 grid-cols-7 items-center">{WEEKDAYS.map((d) => <span key={d} className="text-center text-xs font-medium text-muted">{d.slice(0, 3)}</span>)}</div>
        {rows.map((week) => (
          <div key={week[0]} className="grid grid-cols-7">
            {week.map((date) => {
              const [due, later] = [itemsOn(date), futureOn(date).length];
              const count = due.length + later;
              return (
                <button key={date} type="button" aria-pressed={date === on} aria-current={date === now ? 'date' : undefined} onClick={() => onChoose(date)} className={cx('flex h-12 flex-col items-center gap-0.5 rounded pt-1', date === on && 'bg-tint')}>
                  <span className={cx('flex size-6 items-center justify-center rounded-full font-medium', date === now ? 'bg-accent-fill text-white' : month && !date.startsWith(month) && 'text-faint')}>{Number(date.slice(8))}</span>
                  <span className="sr-only">{`, ${day(date)}, ${count} ${count === 1 ? 'work order' : 'work orders'}`}</span>
                  <span aria-hidden className="flex h-3.5 items-center gap-0.5 text-[11px] text-muted">{count > 3 ? count : <>{due.map((wo) => <span key={wo.id} className={cx('size-1.5 rounded-full', wo.overdue ? 'bg-danger' : 'bg-accent-fill')} />)}{Array.from({ length: later }, (_, i) => <span key={i} className="size-1.5 rounded-full border border-faint" />)}</>}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <section aria-label={day(on)} className="mt-2 border-t border-line pt-3">
        <h3 className="pb-2 font-semibold">{day(on)}</h3>
        {chosen.length ? <ul className="flex flex-col gap-1 [&_a]:h-11 [&_a]:border [&_a]:border-line [&_a]:px-3">{chosen}</ul> : <p className="text-muted">Nothing on this day.</p>}
      </section>
    </>
  );
}

export function CalendarView({ state }: { state: ListState }) {
  const { today } = useFormat();
  const may = useMay();
  const phone = usePhone();
  const toast = useToast();
  const client = useQueryClient();
  const [params, changeParams] = useListParams();
  const openId = useMatch('/workorders/:id/*')?.params.id;
  const [moving, setMoving] = useState<{ id: string; to: string } | null>(null);

  const wanted = calendarDate.safeParse(params.get('on'));
  const on = wanted.success ? wanted.data : today();
  const period: Period = params.get('period') === 'week' ? 'week' : 'month';
  const go = (change: Record<string, string>) =>
    changeParams((p) => {
      for (const [k, v] of Object.entries(change)) p.set(k, v);
    });

  const days = daysOf(on, period);
  const weeks = days.length / 7;
  const [grid, lines] = useLines(weeks);
  const range = { from: days[0]!, to: days.at(-1)! };
  const query = { q: state.q, filter: state.filters };
  const { data, error, refetch } = useQuery({
    queryKey: ['workorders', 'calendar', range, query],
    queryFn: () => api<CalendarPage>(listUrl('/workorders/calendar', query, range)),
    placeholderData: keepPreviousData,
  });
  const items = data?.items ?? [];
  const futureOn = (date: string) => data?.future?.filter((f) => f.dueDate === date) ?? [];
  const onDay = (date: string) => items.filter((wo) => (moving?.id === wo.id ? moving.to : placeOf(wo)) === date);

  const canMove = (wo: WorkOrder) => may('workorder', 'edit', wo);
  const move = async (id: string, to: string) => {
    const wo = items.find((i) => i.id === id);
    if (!wo || moving || placeOf(wo) === to || !canMove(wo)) return;
    setMoving({ id, to });
    try {
      // Work without a due date is listed on its start date, so that is what moves.
      const body = { version: wo.version, ...(wo.dueDate ? { dueDate: to } : { startDate: to }) };
      const saved = await api<WorkOrder>(`/workorders/${id}`, { method: 'PATCH', body });
      client.setQueryData(recordQuery(kind, id).queryKey, saved);
    } catch (err) {
      const [reason] = err instanceof ApiError ? Object.values(err.fields ?? {}) : [];
      toast(reason ?? messageOf(err), 'error');
    }
    await client.invalidateQueries({ queryKey: ['workorders', 'calendar'] });
    setMoving(null);
    refresh(client, 'workorder');
  };

  const now = today();
  const rows = Array.from({ length: weeks }, (_, i) => days.slice(i * 7, i * 7 + 7));
  return (
    <DetailsOver path={kind.path}>
      <section aria-label="Calendar" className="flex h-full flex-col rounded border border-line bg-white p-4 max-md:overflow-y-auto max-md:p-3">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center max-md:flex max-md:shrink-0 max-md:flex-col max-md:items-start max-md:gap-2 max-md:pb-1">
          <RadioGroup<Period> compact label="Show" value={period} onChange={(p) => go({ period: p, on })} options={[{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }]} />
          <div className="flex items-center gap-2 max-md:w-full max-md:justify-between">
            <IconButton label={`Previous ${period}`} className="text-accent" onClick={() => go({ on: shift(on, period, -1) })}><ChevronLeft size={20} aria-hidden /></IconButton>
            <h2 aria-live="polite" className="min-w-40 text-center text-xl font-medium">{periodTitle(on, period)}</h2>
            <IconButton label={`Next ${period}`} className="text-accent" onClick={() => go({ on: shift(on, period, 1) })}><ChevronRight size={20} aria-hidden /></IconButton>
          </div>
          {data && data.total > items.length && <p role="status" className="text-right text-[13px] text-danger">Showing {items.length} of {data.total}. Add a filter to see the rest.</p>}
        </div>
        {error && !data ? <ErrorState error={error} onRetry={() => void refetch()} /> : phone ? (
          <PhoneDays rows={rows} month={period === 'month' ? on.slice(0, 7) : null} on={on} now={now} openId={openId} itemsOn={onDay} futureOn={futureOn} onChoose={(date) => go({ on: date })} />
        ) : (
          <div role="grid" aria-label={periodTitle(on, period)} aria-busy={!data} className="flex min-h-0 flex-1 flex-col">
            <div role="row" className="grid h-11 shrink-0 grid-cols-7 items-center">
              {WEEKDAYS.map((d) => <span key={d} role="columnheader" className="text-center text-xs font-medium tracking-wider text-muted uppercase">{d}</span>)}
            </div>
            <div ref={grid} role="rowgroup" className="grid min-h-0 flex-1 auto-rows-fr rounded border-t border-l border-line">
              {rows.map((week) => (
                <div key={week[0]} role="row" className="grid min-h-0 grid-cols-7">
                  {week.map((date) => (
                    <Day key={date} date={date} faded={period === 'month' && date.slice(0, 7) !== on.slice(0, 7)} isToday={date === now} items={onDay(date)} future={futureOn(date)} lines={period === 'week' ? Infinity : lines} openId={openId} canMove={canMove} onDrop={(id) => void move(id, date)} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </DetailsOver>
  );
}
