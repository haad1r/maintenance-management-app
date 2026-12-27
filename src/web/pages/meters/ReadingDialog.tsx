import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { addReading, type Meter, type Reading, updateReading } from '@shared/contracts/meter';
import { api, messageOf, refresh } from '../../api';
import { useFormat } from '../../format';
import { DateTimeField, Input, TextArea } from '../../ui/controls';
import { FormDialog } from '../../ui/form/FormDialog';
import { bigNumberIn } from '../../ui/form/numbers';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { useToast } from '../../ui/toast';

export function ReadingDialog({ meter, reading, onClose }: { meter: Meter; reading?: Reading | undefined; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const { instant, partsOf, today } = useFormat();
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState('');
  const path = `/meters/${meter.id}/readings${reading ? `/${reading.id}` : ''}`;
  const taken: { date: string | null; time: string | null } = reading ? partsOf(reading.at) : { date: null, time: null };
  const form = useDialogForm({
    start: { value: reading ? String(reading.value) : '', ...taken, note: reading?.note ?? '' },
    toInput: ({ value, date, time, note }) => {
      const same = date === taken.date && time === taken.time;
      // Without a time: now when it was today, and the middle of any other day.
      const now = !date || (!time && date === today());
      return { value: bigNumberIn(value), note, ...(same || now ? {} : { at: instant(date, time ?? '12:00') }) };
    },
    schema: reading ? updateReading : addReading,
    send: async (input: object) => {
      await api(path, { method: reading ? 'PATCH' : 'POST', body: input });
      toast(reading ? 'Reading updated' : 'Reading added');
      void refresh(client, 'meter');
    },
    onDone: onClose,
  });
  const remove = async () => {
    setRemoving(true);
    try {
      await api(path, { method: 'DELETE' });
      toast('Reading removed');
      void refresh(client, 'meter');
      onClose();
    } catch (err) {
      setProblem(messageOf(err));
      setRemoving(false);
    }
  };
  const { values: v, set, errors: e } = form;
  return (
    <FormDialog title={reading ? 'Edit Reading' : 'Add Reading'} form={form} onClose={onClose} remove={reading && { label: 'Remove', pending: removing, error: problem, run: remove }}>
      <Input label={`Reading (${meter.unit})`} inputMode="decimal" autoFocus required value={v.value} onChange={(x) => set('value', x)} error={e.value} hint={!reading && meter.last && `Last: ${meter.last.value.toLocaleString('en-US', { maximumFractionDigits: 3 })}`} />
      <DateTimeField label="Taken On" date={v.date} time={v.time} onChange={(date, time) => (set('date', date), set('time', time))} error={e.at} />
      {!reading && <p className="-mt-2 text-muted">Leave empty if it was taken just now.</p>}
      <TextArea label="Note" rows={2} maxLength={500} value={v.note} onChange={(x) => set('note', x)} error={e.note} />
    </FormDialog>
  );
}
