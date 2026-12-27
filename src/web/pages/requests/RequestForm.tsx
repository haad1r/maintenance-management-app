import { MapPin, Network } from 'lucide-react';
import { useNavigate } from 'react-router';
import { createRequest, type WorkRequest } from '@shared/contracts/request';
import { PRIORITIES, type Priority } from '@shared/contracts/workorder';
import { api } from '../../api';
import { RadioGroup, TextArea } from '../../ui/controls';
import { type Kind, useSaved } from '../../ui/detail/record';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList } from '../../ui/listpage/state';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, placeSource, refItem } from '../../ui/pickers/sources';
import { PRIORITY } from '../../ui/workorder';

export const kind: Kind = { entity: 'request', name: 'Request', path: '/requests', resource: 'requests' };

const locations = placeSource('/requests/choices/location', MapPin);
const assets = placeSource('/requests/choices/asset', Network);

const valuesOf = (r?: WorkRequest) => ({
  title: r?.title ?? '',
  pictures: r?.pictures ?? [],
  description: r?.description ?? '',
  location: r?.location ? [refItem(r.location)] : [],
  asset: r?.asset ? [refItem(r.asset)] : [],
  priority: r?.priority ?? ('none' as Priority),
  files: r?.files ?? [],
});

export function RequestForm({ record }: { record?: WorkRequest }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const form = useRecordForm({
    start: valuesOf(record),
    version: record?.version,
    labels: { title: 'Title', pictures: 'Pictures', description: 'Description', location: 'Location', asset: 'Asset', priority: 'Priority', files: 'Files' },
    toInput: (v) => ({
      title: v.title,
      description: v.description,
      priority: v.priority,
      locationId: v.location[0]?.id ?? null,
      assetId: v.asset[0]?.id ?? null,
      pictures: idsOf(v.pictures),
      files: idsOf(v.files),
    }),
    schema: createRequest,
    save: (body) => api<WorkRequest>(record ? `/requests/${record.id}` : '/requests', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const r = await api<WorkRequest>(`/requests/${record!.id}`);
      return { values: valuesOf(r), version: r.version };
    },
    onSaved: useSaved(kind, !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Request' : 'New Request'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/requests/${record.id}` : '/requests'))}>
      <TitleInput label="Title" placeholder="What needs attention?" autoFocus={!record} value={v.title} onChange={(x) => set('title', x)} error={e.title} />
      <FilePicker label="Pictures" kind="pictures" value={v.pictures} onChange={(x) => set('pictures', x)} error={e.pictures} />
      <TextArea label="Description" placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <RecordPicker label="Location" source={locations} value={v.location} onChange={(x) => set('location', x)} error={e.locationId} />
      <RecordPicker label="Asset" source={assets} value={v.asset} onChange={(x) => set('asset', x)} error={e.assetId} />
      <div className="flex flex-col gap-1.5"><span className="font-semibold">Priority</span><RadioGroup label="Priority" value={v.priority} onChange={(x) => set('priority', x)} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY[p].label }))} /></div>
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
    </RecordForm>
  );
}
