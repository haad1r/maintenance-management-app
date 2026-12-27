import { addTime, changeTime, TIME_TYPES, type TimeEntry, type TimeType } from '@shared/contracts/cost';
import { amountToCents, centsToAmount } from '@shared/money';
import { useCan, useMe } from '../../api';
import { useFormat } from '../../format';
import { Input, Select, TextArea } from '../../ui/controls';
import { FormDialog } from '../../ui/form/FormDialog';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { personItem, personSource, type PickItem } from '../../ui/pickers/sources';
import { durationText, parseDuration } from './duration';
import { type EntryDialogProps, useEntry } from './entries';

export const TIME_TYPE: Record<TimeType, string> = { work: 'Work', travel: 'Travel', other: 'Other' };

export function TimeDialog({ workorderId, entry, forOthers, onClose }: EntryDialogProps<TimeEntry> & { /** Whether this person may write down the work of others. */ forOthers: boolean }) {
  const { user } = useMe();
  const { today } = useFormat();
  const seesMoney = useCan('cost.view');
  const seesPeople = useCan('people.view');
  const { send, removal } = useEntry(workorderId, 'time', entry?.id, onClose);
  const rateBefore = centsToAmount(entry?.rateCents ?? null);
  const form = useDialogForm({
    start: {
      person: (entry ? (entry.person ? [personItem(entry.person)] : []) : [{ id: user.id, name: user.name, kind: 'person' }]) as PickItem[],
      spent: durationText(entry?.minutes ?? null),
      workedOn: entry?.workedOn ?? today(),
      type: entry?.type ?? ('work' as TimeType),
      rate: rateBefore,
      note: entry?.note ?? '',
    },
    toInput: (v) => ({
      ...(v.person[0]?.id === (entry ? entry.person?.id : user.id) ? {} : { userId: v.person[0]?.id ?? '' }),
      minutes: parseDuration(v.spent) ?? Number.NaN,
      workedOn: v.workedOn,
      type: v.type,
      // Left alone, it stays as it was then, or becomes the person's own.
      ...(v.rate === rateBefore ? {} : { rateCents: amountToCents(v.rate) ?? 0 }),
      note: v.note,
    }),
    schema: entry ? changeTime : addTime,
    send: (body: object) => send(body, entry ? 'Time updated' : 'Time added'),
    onDone: onClose,
  });
  const { values: v, set, errors: e } = form;
  return (
    <FormDialog title={entry ? 'Edit Time' : 'Add Time'} form={form} onClose={onClose} remove={entry && { label: 'Remove', ...removal('Time removed') }}>
      {forOthers && seesPeople && <RecordPicker label="Person" source={personSource} required value={v.person} onChange={(x) => set('person', x)} error={e.userId} />}
      <Input label="Time Spent" required placeholder="For example, 1h 30m" value={v.spent} onChange={(x) => set('spent', x)} error={e.minutes} />
      <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
        <Input type="date" label="Date" max="9999-12-31" value={v.workedOn} onChange={(x) => set('workedOn', x)} error={e.workedOn} />
        <Select label="Type" value={v.type} onChange={(x) => set('type', x)} options={TIME_TYPES.map((t) => ({ value: t, label: TIME_TYPE[t] }))} />
      </div>
      {seesMoney && <Input label="Hourly Rate" inputMode="decimal" hint={!entry && 'Leave empty for the rate of this person.'} value={v.rate} onChange={(x) => set('rate', x)} error={e.rateCents} />}
      <TextArea label="Note" rows={2} maxLength={500} value={v.note} onChange={(x) => set('note', x)} error={e.note} />
    </FormDialog>
  );
}
