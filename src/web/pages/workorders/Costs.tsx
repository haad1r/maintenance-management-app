import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Timer, TimerOff } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import type { OtherCost, PartUse, TimeEntry, WorkOrderCosts } from '@shared/contracts/cost';
import type { PlannedPart } from '@shared/contracts/part';
import type { WorkOrder } from '@shared/contracts/workorder';
import { minus, sumOf } from '@shared/stock';
import { api, messageOf, refresh, useCan, useMe } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Button } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { useMay } from '../../ui/detail/record';
import { ErrorState, Skeleton } from '../../ui/display';
import { units } from '../../ui/form/numbers';
import { useToast } from '../../ui/toast';
import { CostDialog } from './CostDialog';
import { durationText } from './duration';
import { PartsDialog } from './PartsDialog';
import { TIME_TYPE, TimeDialog } from './TimeDialog';

type Open = { kind: 'time'; entry?: TimeEntry } | { kind: 'parts'; entry?: PartUse; planned?: PlannedPart } | { kind: 'other'; entry?: OtherCost };

/** Counts from when the timer began, so loading the page again loses nothing. */
function Running({ since }: { since: string | Date }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  // This clock and the server's can differ by a little.
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return <span role="timer" className="font-semibold text-accent tabular-nums">{Math.floor(s / 3600)}:{two(Math.floor(s / 60) % 60)}:{two(s % 60)}</span>;
}

function Kind({ title, total, actions, children }: { title: string; total: ReactNode; actions: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="border-b border-line py-4 first:pt-0">
      <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
        <h4 id={id} className="font-medium">{title}</h4>
        <span className="text-muted">{total}</span>
        <div className="ml-auto flex items-center gap-1">{actions}</div>
      </div>
      <ul>{children}</ul>
    </div>
  );
}

/** A button for those who may change the entry. */
function Line({ name, detail, amount, onOpen }: { name: string; detail: ReactNode; amount: ReactNode; onOpen?: (() => void) | undefined }) {
  const look = 'flex w-full items-center gap-3 rounded px-2 py-2 text-left';
  const inside = (
    <>
      <span className="min-w-0 flex-1 wrap-anywhere">{name}{detail && <span className="block text-[13px] text-muted">{detail}</span>}</span>
      <span className="shrink-0 tabular-nums">{amount}</span>
    </>
  );
  return <li>{onOpen ? <button type="button" onClick={onOpen} className={cx(look, 'hover:bg-hover')}>{inside}</button> : <div className={look}>{inside}</div>}</li>;
}

const named = (r: { name: string; deleted: boolean }) => `${r.name}${r.deleted ? ' (deleted)' : ''}`;

function Body({ wo, costs }: { wo: WorkOrder; costs: WorkOrderCosts }) {
  const client = useQueryClient();
  const toast = useToast();
  const money = useMoney();
  const { day } = useFormat();
  const { user } = useMe();
  const mayEdit = useMay()('workorder', 'edit', wo);
  const works = useCan('workorder.change_status');
  const usesParts = useCan('part.view') && works;
  const seesMoney = useCan('cost.view');
  const [open, setOpen] = useState<Open | null>(null);
  const [pending, setPending] = useState(false);
  const { totals } = costs;
  const mine = (id: string | undefined) => works && (id === user.id || mayEdit);
  const amount = (cents: number | null) => cents !== null && money(cents);
  const running = costs.time.some((t) => t.running && t.person?.id === user.id);
  const dialog = { workorderId: wo.id, onClose: () => setOpen(null) };

  const timer = async (action: 'start' | 'stop', userId?: string) => {
    setPending(true);
    try {
      await api(`/workorders/${wo.id}/timer/${action}`, { method: 'POST', body: userId ? { userId } : {} });
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      await refresh(client, 'workorder');
      setPending(false);
    }
  };
  const add = (label: string, what: Open) => <Button variant="text" size="sm" icon={<Plus size={16} aria-hidden />} aria-label={`Add ${label}`} onClick={() => setOpen(what)}>Add</Button>;
  const usedOf = (id: string) => sumOf(costs.parts.filter((p) => p.part.id === id).map((p) => p.quantity));
  const waiting = wo.parts.map((p) => ({ ...p, quantity: minus(p.quantity, usedOf(p.part.id)) })).filter((p) => p.quantity > 0);

  const timeLine = (t: TimeEntry) => {
    const name = t.person?.name ?? 'Someone';
    const detail = [day(t.workedOn), t.type !== 'work' && TIME_TYPE[t.type], t.note].filter(Boolean).join(', ');
    if (!t.running) {
      const spent = <>{durationText(t.minutes)}{t.costCents !== null && <span className="inline-block min-w-20 pl-4 text-right">{money(t.costCents)}</span>}</>;
      return <Line key={t.id} name={name} detail={detail} amount={spent} onOpen={mine(t.person?.id) ? () => setOpen({ kind: 'time', entry: t }) : undefined} />;
    }
    return (
      <li key={t.id} className="flex items-center gap-3 px-2 py-2">
        <span className="min-w-0 flex-1 wrap-anywhere">{name}<span className="block text-[13px] text-muted">{detail}</span></span>
        <Running since={t.startedAt!} />
        {t.person && t.person.id !== user.id && mine(t.person.id) && <Button variant="text" size="sm" pending={pending} aria-label={`Stop the timer of ${name}`} onClick={() => void timer('stop', t.person!.id)}>Stop</Button>}
      </li>
    );
  };

  return (
    <div>
      <Kind title="Parts" total={amount(totals.partsCents)} actions={usesParts && add('Part', { kind: 'parts' })}>
        {wo.partsAvailable === false && wo.status !== 'done' && <li className="px-2 py-1 text-[13px] text-c-orange">Not enough in stock for what is planned.</li>}
        {waiting.map((p) => (
          <li key={p.part.id} className="flex items-center gap-3 px-2 py-2">
            <span className="min-w-0 flex-1 wrap-anywhere">{named(p.part)}<span className="block text-[13px] text-muted">{p.quantity} planned{p.location && `, from ${named(p.location)}`}</span></span>
            {usesParts && !p.part.deleted && <Button variant="outline" size="sm" aria-label={`Use ${p.part.name}`} onClick={() => setOpen({ kind: 'parts', planned: p.location?.deleted ? { ...p, location: null } : p })}>Use</Button>}
          </li>
        ))}
        {costs.parts.map((p) => <Line key={p.id} name={named(p.part)} detail={`${units(p.quantity)} from ${named(p.location)}`} amount={amount(p.costCents)} onOpen={usesParts && mine(p.by?.id) ? () => setOpen({ kind: 'parts', entry: p }) : undefined} />)}
      </Kind>
      <Kind title="Time" total={totals.minutes > 0 && [durationText(totals.minutes), amount(totals.labourCents)].filter(Boolean).join(', ')} actions={works && (
        <>
          {running ? <Button variant="outline" size="sm" pending={pending} icon={<TimerOff size={16} aria-hidden />} onClick={() => void timer('stop')}>Stop Timer</Button>
            : wo.status !== 'done' && <Button variant="text" size="sm" pending={pending} icon={<Timer size={16} aria-hidden />} onClick={() => void timer('start')}>Start Timer</Button>}
          {add('Time', { kind: 'time' })}
        </>
      )}>
        {costs.time.map(timeLine)}
      </Kind>
      <Kind title="Other Costs" total={amount(totals.otherCents)} actions={works && seesMoney && add('Other Cost', { kind: 'other' })}>
        {costs.other.map((c) => <Line key={c.id} name={c.description} detail={c.vendor && named(c.vendor)} amount={amount(c.amountCents)} onOpen={seesMoney && mine(c.by?.id) ? () => setOpen({ kind: 'other', entry: c }) : undefined} />)}
      </Kind>
      {totals.totalCents !== null && <p className="flex justify-between px-2 pt-4 font-semibold"><span>Total</span><span className="tabular-nums">{money(totals.totalCents)}</span></p>}
      {open?.kind === 'time' && <TimeDialog {...dialog} entry={open.entry} forOthers={mayEdit} />}
      {open?.kind === 'parts' && <PartsDialog {...dialog} entry={open.entry} planned={open.planned} />}
      {open?.kind === 'other' && <CostDialog {...dialog} entry={open.entry} />}
    </div>
  );
}

/** What the work took: parts from the stock, people's time and anything else that was paid for. */
export function Costs({ wo }: { wo: WorkOrder }) {
  const { data, error, refetch } = useQuery({ queryKey: ['workorders', 'costs', wo.id], queryFn: () => api<WorkOrderCosts>(`/workorders/${wo.id}/costs`) });
  return (
    <section aria-label="Time & Cost Tracking" className="flex flex-col gap-4 border-b border-line px-2 py-6">
      <h3 className="text-xl font-semibold">Time & Cost Tracking</h3>
      {data ? <Body wo={wo} costs={data} /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton rows={3} />}
    </section>
  );
}
