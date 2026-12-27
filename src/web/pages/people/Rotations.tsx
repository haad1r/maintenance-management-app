import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarRange, EllipsisVertical, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { Page } from '@shared/filters';
import { createRotation, type Rotation } from '@shared/contracts/workload';
import { addDays, WEEKDAYS } from '@shared/recurrence';
import { USUAL } from '@shared/workload';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button, IconButton, Input } from '../../ui/controls';
import { Avatar, EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { useListState } from '../../ui/listpage/state';
import { Dialog, Menu } from '../../ui/overlays';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, personItem, personSource } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { durationText, parseDuration } from '../workorders/duration';
import { Frame } from './Frame';

const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;

/** "4 days of 10h, then 2 days off". */
export function pattern(minutes: number[]): string {
  const runs: { minutes: number; days: number }[] = [];
  for (const m of minutes) {
    const last = runs.at(-1);
    if (last?.minutes === m) last.days++;
    else runs.push({ minutes: m, days: 1 });
  }
  return runs.map((r) => `${r.days} ${r.days === 1 ? 'day' : 'days'} ${r.minutes ? `of ${durationText(r.minutes)}` : 'off'}`).join(', then ');
}

function RotationDialog({ rotation, onClose }: { rotation: Rotation | null; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const { today } = useFormat();
  const form = useDialogForm({
    start: {
      name: rotation?.name ?? '',
      startDate: rotation?.startDate ?? today(),
      days: (rotation?.minutes ?? USUAL.minutes).map((m) => ({ key: crypto.randomUUID(), text: m ? durationText(m) : '' })),
      members: rotation?.members.map(personItem) ?? [],
    },
    // An empty day is a day off.
    toInput: ({ name, startDate, days, members }) => ({ name, startDate, minutes: days.map((d) => parseDuration(d.text) ?? 0), memberIds: idsOf(members) }),
    schema: createRotation,
    send: async (body) => {
      await api(rotation ? `/rotations/${rotation.id}` : '/rotations', { method: rotation ? 'PATCH' : 'POST', body: { ...body, ...(rotation ? { version: rotation.version } : {}) } });
      await refresh(client, 'rotation');
      toast(rotation ? 'Rotation updated' : 'Rotation created');
    },
    onDone: onClose,
  });
  const { values: v, errors: e, set } = form;
  const dated = /^\d{4}-\d\d-\d\d$/.test(v.startDate);
  return (
    <FormDialog wide title={rotation ? 'Edit Rotation' : 'New Rotation'} action={rotation ? 'Update' : 'Create'} form={form} onClose={onClose}>
      <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
        <Input label="Name" required maxLength={80} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
        <Input type="date" label="First Day" required max="9999-12-31" value={v.startDate} onChange={(x) => set('startDate', x)} error={e.startDate} />
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="pb-1 font-semibold">Working Hours</legend>
        <p className="text-muted">After the last day it starts again with the first. Leave a day empty for a day off.</p>
        {e.minutes && <p role="alert" className="text-danger">{e.minutes}</p>}
        <ol className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
          {v.days.map((d, n) => (
            <li key={d.key} className="flex items-start gap-1">
              <Input label={`Day ${n + 1}${dated ? ` (${weekday(addDays(v.startDate, n)).slice(0, 3)})` : ''}`} placeholder="Off" value={d.text} onChange={(text) => set('days', v.days.map((x) => (x === d ? { ...x, text } : x)))} error={e[`minutes.${n}`]} />
              {v.days.length > 1 && <IconButton label={`Remove day ${n + 1}`} className="mt-7 size-8" onClick={() => set('days', v.days.filter((x) => x !== d))}><X size={14} aria-hidden /></IconButton>}
            </li>
          ))}
        </ol>
        {v.days.length < 30 && <Button variant="text" size="sm" className="self-start" icon={<Plus size={16} aria-hidden />} onClick={() => set('days', [...v.days, { key: crypto.randomUUID(), text: '' }])}>Add Day</Button>}
      </fieldset>
      <RecordPicker label="Users" source={personSource} multiple value={v.members} onChange={(x) => set('members', x)} error={e.memberIds} />
      <p className="-mt-2 text-[13px] text-muted">Someone can have one rotation. Adding them here takes them out of another.</p>
    </FormDialog>
  );
}

function RemoveDialog({ rotation, onClose }: { rotation: Rotation; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const run = async () => {
    setPending(true);
    try {
      await api(`/rotations/${rotation.id}`, { method: 'DELETE' });
      await refresh(client, 'rotation');
      toast('Rotation deleted');
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`Delete ${rotation.name}?`} description="Its users go back to Monday to Friday, 8 hours a day." footer={
      <><Button variant="text" onClick={onClose}>Cancel</Button><Button variant="danger" pending={pending} onClick={() => void run()}>Delete</Button></>
    }>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}

/** When people work, which the Workload View compares with what is planned for them. */
export function Rotations() {
  const canManage = useCan('people.manage');
  const { day } = useFormat();
  const state = useListState({ key: 'rotations', filters: [], sorts: [{ value: 'name', label: 'Name' }], defaultSort: 'name:asc', views: ['table'] });
  const { data, error, refetch } = useQuery({ queryKey: ['rotations'], queryFn: () => api<Page<Rotation>>('/rotations') });
  const [editing, setEditing] = useState<Rotation | 'new' | null>(null);
  const [removing, setRemoving] = useState<Rotation | null>(null);
  const shown = data?.items.filter((r) => r.name.toLowerCase().includes(state.q.toLowerCase())) ?? [];
  const head = 'h-12 border-b border-line px-4 font-medium text-muted';
  return (
    <Frame tab="rotations" state={state} searchLabel="Search Rotations" action={canManage && <Button icon={<Plus size={17} aria-hidden />} onClick={() => setEditing('new')}>New Rotation</Button>}>
      <div className="flex h-full flex-col gap-4 overflow-y-auto">
        <p className="text-muted">A rotation says when its users work, for the Workload View. Without one it is Monday to Friday, 8 hours a day.</p>
        {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : !shown.length ? <EmptyState icon={CalendarRange} title={data.total ? 'No rotations match your search.' : 'No rotations yet.'} /> : (
          <div className="rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
            <table aria-label="Rotations" className="w-full max-md:min-w-[820px] table-fixed border-separate border-spacing-0 text-left [&_tbody_tr:last-child_td]:border-b-0">
              <thead><tr><th scope="col" className={head}>Name</th><th scope="col" className={head}>Pattern</th><th scope="col" className={`${head} w-40`}>First Day</th><th scope="col" className={head}>Users</th><th scope="col" className={`${head} w-16`}><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="*:border-b *:border-line *:px-4 *:py-3">
                    <td className="font-medium wrap-anywhere">{r.name}</td>
                    <td>{pattern(r.minutes)}</td>
                    <td className="text-muted">{day(r.startDate)}</td>
                    <td><span className="flex flex-wrap items-center gap-x-3 gap-y-1">{r.members.length ? r.members.map((m) => <span key={m.id} className="flex items-center gap-1.5"><Avatar size={20} name={m.name} src={m.avatarUrl} />{m.name}</span>) : <span className="text-muted">Nobody yet</span>}</span></td>
                    <td>{canManage && <Menu label={`Actions for ${r.name}`} trigger={<IconButton label={`Actions for ${r.name}`}><EllipsisVertical size={18} aria-hidden /></IconButton>} items={[{ label: 'Edit', onSelect: () => setEditing(r) }, { label: 'Delete', danger: true, onSelect: () => setRemoving(r) }]} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <RotationDialog rotation={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {removing && <RemoveDialog rotation={removing} onClose={() => setRemoving(null)} />}
    </Frame>
  );
}
