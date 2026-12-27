import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { addPartUse, changePartUse, type PartUse, type UsedPart } from '@shared/contracts/cost';
import type { Part, PlannedPart } from '@shared/contracts/part';
import { sumOf } from '@shared/stock';
import { Input } from '../../ui/controls';
import { recordQuery } from '../../ui/detail/record';
import { FormDialog } from '../../ui/form/FormDialog';
import { numberIn, signed } from '../../ui/form/numbers';
import { useDialogForm } from '../../ui/form/useDialogForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { locationSource, partSource, type PickItem, refItem } from '../../ui/pickers/sources';
import { partKind } from '../parts/common';
import { type EntryDialogProps, useEntry } from './entries';

/** Takes parts from the stock for this work. `planned` fills in what was expected. */
export function PartsDialog({ workorderId, entry, planned, onClose }: EntryDialogProps<PartUse> & { planned?: PlannedPart | undefined }) {
  const { send, removal } = useEntry(workorderId, 'parts', entry?.id, onClose);
  const from = entry ?? planned;
  const [chosen, setChosen] = useState<PickItem[]>(from ? [refItem(from.part)] : []);
  const partId = chosen[0]?.id ?? '';
  const { data: part } = useQuery({ ...recordQuery<Part>(partKind, partId), enabled: !!partId && !chosen[0]?.gone });
  const [picked, setPicked] = useState<PickItem[] | null>(from?.location ? [refItem(from.location)] : null);
  // Until one is chosen here, the only place that has the part is taken.
  const location = picked ?? (part?.stock.length === 1 ? [refItem(part.stock[0]!.location)] : []);
  const form = useDialogForm({
    start: { quantity: from ? String(from.quantity) : '' },
    toInput: (v) => ({ ...(entry ? {} : { partId }), locationId: location[0]?.id ?? '', quantity: numberIn(v.quantity) }),
    schema: entry ? changePartUse : addPartUse,
    send: (body: object) => send<UsedPart>(body, ({ left }) => (left < 0 ? `Saved. ${location[0]?.name} now has ${signed(left)} on record, so count what is there.` : entry ? 'Part updated' : 'Part added')),
    onDone: onClose,
  });
  const { values: v, set, errors: e } = form;
  const there = part?.stock.find((s) => s.location.id === location[0]?.id)?.quantity ?? 0;
  // What this entry took can be taken again.
  const free = entry && entry.location.id === location[0]?.id ? sumOf([there, entry.quantity]) : there;
  const said = `${numberIn(v.quantity) > free && free > 0 ? 'Only ' : ''}${signed(free)} on record there${numberIn(v.quantity) > free ? '. You can save this anyway.' : ''}`;
  return (
    <FormDialog title={entry ? 'Edit Part Used' : 'Add Part'} form={form} onClose={onClose} remove={entry && { label: 'Put Back', ...removal('Put back in stock') }}>
      <RecordPicker label="Part" source={partSource} disabled={!!entry} required value={chosen} onChange={(x) => {
        setChosen(x);
        setPicked(null);
      }} error={chosen.length ? undefined : e.partId} />
      <RecordPicker label="Location" source={locationSource} value={location} onChange={setPicked} error={location.length ? undefined : e.locationId} />
      <Input label="Units Used" required inputMode="decimal" value={v.quantity} onChange={(x) => set('quantity', x)} error={e.quantity} hint={!!part && location.length > 0 && said} />
    </FormDialog>
  );
}
