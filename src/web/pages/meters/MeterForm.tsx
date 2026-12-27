import { useNavigate } from 'react-router';
import { createMeter, type Meter } from '@shared/contracts/meter';
import { COMMON_UNITS } from '@shared/meters';
import { api } from '../../api';
import { TextArea } from '../../ui/controls';
import { useSaved } from '../../ui/detail/record';
import { SuggestInput } from '../../ui/form/fields';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList } from '../../ui/listpage/state';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, idsOf, locationSource, refItem } from '../../ui/pickers/sources';
import { meterKind } from './common';
import { PeriodField, periodInput, periodText } from './PeriodField';

const valuesOf = (m?: Meter) => ({
  name: m?.name ?? '',
  pictures: m?.pictures ?? [],
  description: m?.description ?? '',
  unit: m?.unit ?? '',
  asset: m?.asset ? [refItem(m.asset)] : [],
  location: m?.location ? [refItem(m.location)] : [],
  frequency: periodText(m?.frequency ?? null),
  files: m?.files ?? [],
});

export function MeterForm({ record }: { record?: Meter }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const form = useRecordForm({
    start: valuesOf(record),
    version: record?.version,
    labels: { name: 'Name', pictures: 'Pictures', description: 'Description', unit: 'Measurement Unit', asset: 'Asset', location: 'Location', frequency: 'Reading Frequency', files: 'Files' },
    inputs: { asset: ['assetId'], location: ['locationId'] },
    toInput: ({ asset, location, frequency, pictures, files, ...rest }) => ({
      ...rest,
      assetId: asset[0]?.id ?? null,
      locationId: location[0]?.id ?? null,
      frequency: periodInput(frequency),
      pictures: idsOf(pictures),
      files: idsOf(files),
    }),
    schema: createMeter,
    save: (body) => api<Meter>(record ? `/meters/${record.id}` : '/meters', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const m = await api<Meter>(`/meters/${record!.id}`);
      return { values: valuesOf(m), version: m.version };
    },
    onSaved: useSaved(meterKind, !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Meter' : 'New Meter'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/meters/${record.id}` : '/meters'))}>
      <TitleInput label="Name" placeholder="Enter Meter Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <FilePicker label="Pictures" hideLabel kind="pictures" value={v.pictures} onChange={(x) => set('pictures', x)} error={e.pictures} />
      <TextArea label="Description" placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <SuggestInput label="Measurement Unit" required kind="meter_units" common={COMMON_UNITS} placeholder="Choose one or type your own" value={v.unit} onChange={(x) => set('unit', x)} error={e.unit} />
      <RecordPicker label="Asset" source={assetSource} value={v.asset} onChange={(x) => set('asset', x)} error={e.assetId} />
      <RecordPicker label="Location" source={locationSource} value={v.location} onChange={(x) => set('location', x)} error={e.locationId} />
      <fieldset className="flex flex-col gap-3 border-t border-line pt-6">
        <legend className="float-left w-full font-semibold">Reading Frequency</legend>
        <p className="text-muted">The meter is marked as overdue when nobody has read it for this long.</p>
        <PeriodField value={v.frequency} onChange={(x) => set('frequency', x)} error={e['frequency.every'] ?? e.frequency} />
      </fieldset>
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
    </RecordForm>
  );
}
