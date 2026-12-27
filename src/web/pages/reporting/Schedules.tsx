import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EllipsisVertical } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { EVERY, type ExportSchedule, type ExportSettings, exportSearch, scheduleInput } from '@shared/contracts/export';
import { exportDef } from '@shared/exports';
import { RANGE_PRESETS } from '@shared/reports';
import { api, messageOf, useMe } from '../../api';
import { useFormat } from '../../format';
import { IconButton, Input, Select, Toggle } from '../../ui/controls';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { Menu } from '../../ui/overlays';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, personItem, personSource, type PickItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';

const KEY = ['exportschedules'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const EVERY_LABEL = { day: 'Every day', week: 'Every week', month: 'Every month' };

function useWhen() {
  const { time } = useFormat();
  return (s: ExportSchedule) => `${s.every === 'day' ? 'Every day' : s.every === 'week' ? `Every ${DAYS[s.weekday! - 1]}` : s.monthDay === 31 ? 'On the last day of every month' : `On day ${s.monthDay} of every month`} at ${time(s.time)}`;
}

export function ScheduleDialog({ settings, schedule, onClose }: { settings: ExportSettings; schedule?: ExportSchedule; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const { user } = useMe();
  const def = exportDef(settings.kind);
  const form = useDialogForm({
    start: {
      name: schedule?.name ?? def.title,
      every: schedule?.every ?? ('week' as const),
      weekday: String(schedule?.weekday ?? 1),
      monthDay: String(schedule?.monthDay ?? 1),
      time: schedule?.time ?? '08:00',
      people: schedule?.recipients.map(personItem) ?? ([{ id: user.id, name: user.name, kind: 'person', avatarUrl: user.image }] as PickItem[]),
    },
    toInput: ({ people, ...v }) => ({ ...v, settings, weekday: v.every === 'week' ? Number(v.weekday) : null, monthDay: v.every === 'month' ? Number(v.monthDay || NaN) : null, recipientIds: idsOf(people), active: schedule?.active ?? true }),
    schema: scheduleInput,
    send: (input) => api(schedule ? `/exports/schedules/${schedule.id}` : '/exports/schedules', { method: schedule ? 'PATCH' : 'POST', body: input }),
    onDone: () => {
      void client.invalidateQueries({ queryKey: KEY });
      toast(schedule ? 'Saved.' : 'Scheduled.');
      onClose();
    },
  });
  const { values: v, errors, set } = form;
  const days = def.dated && 'preset' in settings.range ? RANGE_PRESETS[settings.range.preset] : null;
  return (
    <FormDialog title={schedule ? 'Edit Schedule' : 'Schedule This Export'} description={`People get an email with a link to ${def.title}${days ? ` for ${days}` : ''}, as chosen here. Each sees what they may see.`} form={form} onClose={onClose}>
      {errors['settings.range'] && <p role="alert" className="text-danger">{errors['settings.range']}</p>}
      <Input label="Name" value={v.name} onChange={(x) => set('name', x)} error={errors.name} />
      <Select label="How often" value={v.every} onChange={(x) => set('every', x)} options={EVERY.map((value) => ({ value, label: EVERY_LABEL[value] }))} />
      {v.every === 'week' && <Select label="Day" value={v.weekday} onChange={(x) => set('weekday', x)} options={DAYS.map((label, i) => ({ value: String(i + 1), label }))} error={errors.weekday} />}
      {v.every === 'month' && <Input label="Day of the month" hint="With 31 it is always the last day." inputMode="numeric" value={v.monthDay} onChange={(x) => set('monthDay', x)} error={errors.monthDay} />}
      <Input label="Time" type="time" value={v.time} onChange={(x) => set('time', x)} error={errors.time} />
      <RecordPicker label="Send to" multiple source={personSource} value={v.people} onChange={(x) => set('people', x)} error={errors.recipientIds} />
    </FormDialog>
  );
}

/** What is sent by itself. Those who run the organization see everyone's. */
export function Schedules() {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api<{ items: ExportSchedule[] }>('/exports/schedules') });
  const client = useQueryClient();
  const toast = useToast();
  const when = useWhen();
  const { dateTime } = useFormat();
  const { user } = useMe();
  const [editing, setEditing] = useState<ExportSchedule | null>(null);
  if (!data?.items.length) return null;
  const run = async (action: Promise<unknown>) => {
    try {
      await action;
    } catch (err) {
      toast(messageOf(err), 'error');
    }
    await client.invalidateQueries({ queryKey: KEY });
  };
  const pause = ({ id, recipients, ...s }: ExportSchedule, active: boolean) => run(api(`/exports/schedules/${id}`, { method: 'PATCH', body: { name: s.name, settings: s.settings, every: s.every, weekday: s.weekday, monthDay: s.monthDay, time: s.time, recipientIds: idsOf(recipients), active } }));
  return (
    <section aria-label="Scheduled Exports" className="rounded border border-line bg-white p-6 max-md:p-4">
      <h2 className="pb-2 text-lg font-semibold">Scheduled Exports</h2>
      <ul>
        {data.items.map((s) => (
          <li key={s.id} className="flex items-center gap-4 border-t border-line py-3 max-md:gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium wrap-anywhere"><Link to={`/reporting/exports?${exportSearch(s.settings)}`} className="text-primary hover:underline">{s.name}</Link> <span className="font-normal text-muted">{exportDef(s.settings.kind).title}</span></p>
              <p className="text-[13px] text-muted">{when(s)}, to {s.recipients.map((p) => p.name).join(', ') || 'nobody'}{s.createdBy && s.createdBy.id !== user.id && `. Made by ${s.createdBy.name}`}</p>
              <p className="text-[13px] text-muted">{s.active ? `Next on ${dateTime(s.nextAt)}` : s.ownerMayGet || !s.createdBy ? 'Paused' : `Stopped, because ${s.createdBy.name} may no longer see this list. Switch it on to take it over.`}{s.lastSentAt && `, last sent on ${dateTime(s.lastSentAt)}`}</p>
              {s.unreached.length > 0 && <p className="text-[13px] text-danger">No email goes to {s.recipients.filter((p) => s.unreached.includes(p.id)).map((p) => p.name).join(', ')}, who may not see this list.</p>}
            </div>
            <Toggle label={`Send ${s.name}`} checked={s.active} onChange={(on) => void pause(s, on)} />
            <Menu label={`Actions for ${s.name}`} trigger={<IconButton label={`Actions for ${s.name}`}><EllipsisVertical size={17} aria-hidden /></IconButton>} items={[
              { label: 'Edit', onSelect: () => setEditing(s) },
              { label: 'Delete', danger: true, onSelect: () => void run(api(`/exports/schedules/${s.id}`, { method: 'DELETE' })) },
            ]} />
          </li>
        ))}
      </ul>
      {editing && <ScheduleDialog settings={editing.settings} schedule={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
