import { useState } from 'react';
import { useNavigate } from 'react-router';
import { createPlan, type Plan, PLAN_MODES } from '@shared/contracts/plan';
import { PRIORITIES } from '@shared/contracts/workorder';
import { period } from '@shared/meters';
import { fresh, skipTo, upcoming } from '@shared/planning';
import { api } from '../../api';
import { useFormat } from '../../format';
import { Button, Input, RadioGroup, TextArea } from '../../ui/controls';
import { useSaved } from '../../ui/detail/record';
import { numberIn } from '../../ui/form/numbers';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList } from '../../ui/listpage/state';
import { Dialog } from '../../ui/overlays';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { categorySource, idsOf, peopleSource, personItem, refItem, teamItem, vendorSource } from '../../ui/pickers/sources';
import { PRIORITY } from '../../ui/workorder';
import { durationText, parseDuration } from '../workorders/duration';
import { MODE, planKind, titlesOf } from './common';
import { intervalInput, Intervals, intervalText, newInterval } from './Intervals';
import { newTarget, targetInput, Targets, targetText } from './Targets';

const valuesOf = (today: string, p?: Plan) => ({
  name: p?.name ?? '',
  description: p?.description ?? '',
  targets: p ? p.targets.map(targetText) : [newTarget('asset')],
  intervals: p ? p.intervals.map(intervalText) : [newInterval()],
  mode: p?.mode ?? 'fixed',
  startDate: p?.startDate ?? today,
  horizonDays: String(p?.horizonDays ?? 14),
  startDaysBefore: String(p?.startDaysBefore ?? 0),
  assigned: p ? [...p.assignees.map(personItem), ...p.teams.map(teamItem)] : [],
  priority: p?.priority ?? 'none',
  estimated: durationText(p?.estimatedMinutes ?? null),
  categories: p?.categories.map(refItem) ?? [],
  vendors: p?.vendors.map(refItem) ?? [],
});
type Values = ReturnType<typeof valuesOf>;

const toInput = ({ targets, intervals, horizonDays, startDaysBefore, assigned, estimated, categories, vendors, ...rest }: Values) => ({
  ...rest,
  targets: targets.map(targetInput),
  intervals: intervals.map(intervalInput),
  horizonDays: numberIn(horizonDays),
  startDaysBefore: numberIn(startDaysBefore),
  assigneeIds: idsOf(assigned.filter((a) => a.kind !== 'team')),
  teamIds: idsOf(assigned.filter((a) => a.kind === 'team')),
  estimatedMinutes: parseDuration(estimated),
  categoryIds: idsOf(categories),
  vendorIds: idsOf(vendors),
});

/** The parts that decide when work is due. Changing one replaces the work made ahead. */
const scheduleOf = (v: Values) => {
  const { mode, startDate, targets, intervals } = toInput(v);
  return JSON.stringify([mode, startDate, targets, intervals.map(({ id, time, usage }) => [id, time, usage])]);
};

/** The first dates, worked out as the server does. */
function NextDates({ values: v }: { values: Values }) {
  const { day, today } = useFormat();
  if (!createPlan.shape.startDate.safeParse(v.startDate).success) return null;
  const timed = v.intervals.map((i) => ({ ...intervalInput(i), title: i.title })).flatMap((i) => (period.safeParse(i.time).success ? [{ ...i, time: i.time! as { every: number; unit: 'day' } }] : []));
  const next = upcoming(timed, (id) => skipTo(timed.find((i) => i.id === id)!.time, fresh(v.startDate), today()), 6);
  if (!next.length) return null;
  return (
    <section aria-label="Next Dates" className="flex flex-col gap-2 rounded bg-tint px-4 py-3">
      <h3 className="font-semibold">Next Dates</h3>
      <ul className="flex flex-col gap-1">{next.map((u) => <li key={u.date} className="flex gap-4"><span className="w-24 shrink-0">{day(u.date)}</span><span className="min-w-0 wrap-anywhere text-muted">{titlesOf(timed, u.intervalIds)}</span></li>)}</ul>
      {v.mode === 'floating' && <p className="text-muted">If each is done on the day it is due.</p>}
    </section>
  );
}

export function PlanForm({ record }: { record?: Plan }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const { today } = useFormat();
  const [asking, setAsking] = useState(false);
  const form = useRecordForm({
    start: valuesOf(today(), record),
    version: record?.version,
    labels: { name: 'Name', description: 'Description', targets: 'What to Maintain', intervals: 'What to Do, and How Often', mode: 'Dates', startDate: 'Start Date', horizonDays: 'Days Ahead', startDaysBefore: 'Start Before Due Date', assigned: 'Assigned To', priority: 'Priority', estimated: 'Estimated Time', categories: 'Categories', vendors: 'Vendors' },
    inputs: { assigned: ['assigneeIds', 'teamIds'], estimated: ['estimatedMinutes'], categories: ['categoryIds'], vendors: ['vendorIds'] },
    toInput,
    schema: createPlan,
    save: (body) => api<Plan>(record ? `/plans/${record.id}` : '/plans', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const p = await api<Plan>(`/plans/${record!.id}`);
      return { values: valuesOf(today(), p), version: p.version };
    },
    onSaved: useSaved(planKind, !record),
  });
  const { values: v, set, errors: e } = form;
  const submit = async () => {
    const replaces = record && record.openWork > 0 && scheduleOf(v) !== scheduleOf(valuesOf(today(), record)) && createPlan.safeParse(toInput(v)).success;
    if (replaces) setAsking(true);
    else await form.submit();
  };
  return (
    <RecordForm form={{ ...form, submit }} title={record ? 'Edit Maintenance Plan' : 'New Maintenance Plan'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/plans/${record.id}` : '/plans'))}>
      <TitleInput label="Name" placeholder="Enter Plan Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <TextArea label="Description" placeholder="Add a description" hint="Shown on every work order of this plan." value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <div>
        <Targets value={v.targets} onChange={(x) => set('targets', x)} byUsage={v.intervals.some((i) => i.by !== 'time')} errors={e} />
        <Intervals value={v.intervals} onChange={(x) => set('intervals', x)} errors={e} />
      </div>
      <fieldset className="flex flex-col gap-6 border-t border-line pt-6">
        <legend className="float-left w-full text-lg font-semibold">When</legend>
        <div className="flex flex-col gap-2">
          <span className="font-semibold">Count the Dates</span>
          <RadioGroup label="Count the Dates" value={v.mode} onChange={(x) => set('mode', x)} options={PLAN_MODES.map((m) => ({ value: m, label: MODE[m].label }))} error={e.mode} />
          <p className="text-muted">{MODE[v.mode].hint}</p>
        </div>
        <Input type="date" label="Start Date" min="2000-01-01" max="2099-12-31" hint="Dates are counted from here, so the first work comes one period later." value={v.startDate} onChange={(x) => set('startDate', x)} error={e.startDate} />
        {/* A saved plan that only changes otherwise goes on from where it is, which its own page shows. */}
        {(!record || v.startDate !== record.startDate) && <NextDates values={v} />}
        <Input label="Make Work Orders This Many Days Ahead" inputMode="numeric" value={v.horizonDays} onChange={(x) => set('horizonDays', x)} error={e.horizonDays} />
        <Input label="Start This Many Days Before the Due Date" inputMode="numeric" value={v.startDaysBefore} onChange={(x) => set('startDaysBefore', x)} error={e.startDaysBefore} />
      </fieldset>
      <fieldset className="flex flex-col gap-6 border-t border-line pt-6">
        <legend className="float-left w-full text-lg font-semibold">The Work Orders</legend>
        <RecordPicker label="Assigned To" source={peopleSource} multiple value={v.assigned} onChange={(x) => set('assigned', x)} error={e.assigneeIds ?? e.teamIds} />
        <div className="flex flex-col gap-1.5">
          <span className="font-semibold">Priority</span>
          <RadioGroup label="Priority" value={v.priority} onChange={(x) => set('priority', x)} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY[p].label }))} error={e.priority} />
        </div>
        <Input label="Estimated Time" placeholder="For example, 1h 30m" value={v.estimated} onChange={(x) => set('estimated', x)} error={e.estimatedMinutes} />
        <RecordPicker label="Categories" source={categorySource} multiple value={v.categories} onChange={(x) => set('categories', x)} error={e.categoryIds} />
        <RecordPicker label="Vendors" source={vendorSource} multiple value={v.vendors} onChange={(x) => set('vendors', x)} error={e.vendorIds} />
      </fieldset>
      <Dialog open={asking} onClose={() => setAsking(false)} title="Change the schedule?" description="Work orders of this plan that are due later and that nobody has touched will be deleted and made again for the new dates. All others stay as they are." footer={
        <>
          <Button variant="text" onClick={() => setAsking(false)}>Cancel</Button>
          <Button onClick={() => (setAsking(false), void form.submit())}>Change Schedule</Button>
        </>
      } />
    </RecordForm>
  );
}
