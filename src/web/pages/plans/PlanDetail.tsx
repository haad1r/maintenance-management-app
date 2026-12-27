import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Plan } from '@shared/contracts/plan';
import type { WorkOrder } from '@shared/contracts/workorder';
import { valueText } from '@shared/meters';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat } from '../../format';
import { Toggle } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, LongText, refLinks, Section, teamList } from '../../ui/detail/Detail';
import { recordQuery, useMay } from '../../ui/detail/record';
import { ErrorState, Person, Skeleton } from '../../ui/display';
import { LoadMore } from '../../ui/LoadMore';
import { useToast } from '../../ui/toast';
import { usePages } from '../../ui/usePages';
import { CategoryChip, PRIORITY, WorkOrderLine } from '../../ui/workorder';
import { durationText } from '../workorders/duration';
import { MODE, oftenText, PLACE, placeOf, planKind, titlesOf } from './common';

const daysText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export function PlanDetail({ record: p }: { record: Plan }) {
  const may = useMay();
  const client = useQueryClient();
  const toast = useToast();
  const { day } = useFormat();
  const seesOrders = useCan('workorder.view');
  const [deleting, setDeleting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const mayEdit = may('plan', 'edit', p);
  const change = async (active: boolean) => {
    setSwitching(true);
    try {
      client.setQueryData(recordQuery(planKind, p.id).queryKey, await api<Plan>(`/plans/${p.id}`, { method: 'PATCH', body: { version: p.version, active } }));
      void refresh(client, 'plan');
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setSwitching(false);
    }
  };
  // Every meter may count in something else.
  const measured = [...new Set(p.targets.flatMap((t) => t.meter?.unit ?? []))];
  const unit = measured.length === 1 ? measured[0]! : '';
  const several = p.targets.length > 1;
  const nameOf = (targetId: string) => {
    const target = p.targets.find((t) => t.id === targetId);
    return (target && placeOf(target)?.name) ?? '';
  };
  return (
    <Detail
      title={p.name}
      actions={<span className="flex items-center gap-2"><Toggle label="Active" checked={p.active} disabled={!mayEdit || switching} onChange={(on) => void change(on)} /><span aria-hidden>{p.active ? 'Active' : 'Paused'}</span></span>}
      editPath={mayEdit ? `/plans/${p.id}/edit` : undefined}
      menu={may('plan', 'delete', p) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
    >
      {!p.active && <p role="status" className="rounded bg-warn-tint px-4 py-3">This plan is paused. Nothing is made until it is switched on again.</p>}
      <LongText title="Description" text={p.description} />
      <Section title="What to Maintain">
        <ul className="flex flex-col gap-3">
          {p.targets.map((t) => {
            const { icon: Icon, path } = PLACE[t.asset ? 'asset' : 'location'];
            const place = placeOf(t);
            return (
              <li key={t.id} className="flex gap-3">
                <Icon size={17} className="mt-0.5 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0 flex-1 wrap-anywhere">{place && refLinks(path, [place])}{t.meter && <span className="flex flex-wrap gap-1 text-muted">Counted by {refLinks('/meters', [t.meter])}</span>}</div>
              </li>
            );
          })}
        </ul>
      </Section>
      <Section title="What to Do, and How Often">
        <ul className="flex flex-col gap-5">
          {p.intervals.map((i) => (
            <li key={i.id} className="flex flex-col gap-1 wrap-anywhere">
              <span className="font-medium">{i.title}</span>
              <span>{oftenText(i, unit)}</span>
              {i.description && <span className="whitespace-pre-line text-muted">{i.description}</span>}
              {i.procedure && refLinks('/procedures', [i.procedure])}
            </li>
          ))}
        </ul>
      </Section>
      {p.active && (p.upcoming.length > 0 || p.usage.length > 0) && (
        <Section title="Coming Up">
          {p.upcoming.length > 0 && (
            <ul>
              {p.upcoming.map((u) => (
                <li key={`${u.targetId} ${u.date}`} className="flex gap-4 border-t border-line py-2.5 first:border-t-0 first:pt-0">
                  <span className="w-24 shrink-0">{day(u.date)}</span>
                  <span className="min-w-0 wrap-anywhere">{titlesOf(p.intervals, u.intervalIds)}{several && <span className="block text-[13px] text-muted">{nameOf(u.targetId)}</span>}</span>
                </li>
              ))}
            </ul>
          )}
          {p.usage.length > 0 && (
            <ul className="flex flex-col gap-2">
              {p.usage.map((u) => {
                const meter = p.targets.find((t) => t.id === u.targetId)?.meter;
                return (
                  <li key={`${u.targetId} ${u.intervalId}`} className="wrap-anywhere">
                    <span>{titlesOf(p.intervals, [u.intervalId])} {u.at === null ? 'starts counting at the first reading' : `at ${valueText(u.at, meter?.unit ?? '')}`}</span>
                    {several && <span className="block text-[13px] text-muted">{nameOf(u.targetId)}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {p.mode === 'floating' && p.openWork > 0 && <p className="text-muted">These are made once the open work is done, and move along when it is late.</p>}
        </Section>
      )}
      {seesOrders && <Made plan={p} />}
      <Facts items={[['Dates', MODE[p.mode].label], ['Start Date', day(p.startDate)], ['Made Ahead', daysText(p.horizonDays)], ['Starts Before Due Date', p.startDaysBefore > 0 && daysText(p.startDaysBefore)]]} />
      <Facts items={[
        ['Assigned To', p.assignees.length > 0 && <span className="flex flex-wrap gap-3">{p.assignees.map((a) => <Person key={a.id} person={a} />)}</span>],
        ['Teams', teamList(p.teams)],
        ['Priority', p.priority !== 'none' && PRIORITY[p.priority].label],
        ['Estimated Time', durationText(p.estimatedMinutes)],
        ['Categories', p.categories.length > 0 && <span className="flex flex-wrap gap-2">{p.categories.map((c) => <CategoryChip key={c.id} category={c} />)}</span>],
        ['Vendors', refLinks('/vendors', p.vendors)],
      ]} />
      <CreatedBy record={p} />
      <DeleteDialog kind={planKind} record={p} open={deleting} onClose={() => setDeleting(false)} />
    </Detail>
  );
}

function Made({ plan }: { plan: Plan }) {
  const filter = [{ field: 'plan', op: 'in' as const, values: [plan.id] }];
  const list = usePages<WorkOrder>(['workorders', 'of', plan.id], '/workorders', { filter, sort: 'createdAt:desc' }, 5);
  if (list.error) return <Section title="Work Orders"><ErrorState error={list.error} onRetry={() => void list.refetch()} /></Section>;
  if (!list.data) return <Section title="Work Orders"><Skeleton rows={2} /></Section>;
  return (
    <Section title={`Work Orders (${list.total})`} side={list.total > 5 && <Link to={`/workorders?${new URLSearchParams({ filter: JSON.stringify(filter) })}`} className="text-accent hover:underline">See All</Link>}>
      {!list.items.length ? <p className="text-muted">None have been made yet.</p> : <div className="border-t border-line">{list.items.map((wo) => <WorkOrderLine key={wo.id} wo={wo} to={`/workorders/${wo.id}`} />)}<LoadMore list={list} /></div>}
    </Section>
  );
}
