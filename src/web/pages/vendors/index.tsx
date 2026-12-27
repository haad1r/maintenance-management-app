import { useQueryClient } from '@tanstack/react-query';
import { Cog, MapPin, Network, Store, Tag, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { type RouteObject, useNavigate, useParams } from 'react-router';
import { createVendor, type Vendor, type VendorContact } from '@shared/contracts/vendor';
import { api, refresh, useCan } from '../../api';
import { TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, Files, Loaded, LongText, OnDay, Pictures, refLinks, Section } from '../../ui/detail/Detail';
import { type Kind, recordQuery, useMay, useSaved } from '../../ui/detail/record';
import { WorkOrderHistory } from '../../ui/detail/WorkOrderHistory';
import { IconTile, initials } from '../../ui/display';
import { ColourPicker, TypesInput } from '../../ui/form/fields';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { useKeepList } from '../../ui/listpage/state';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, idsOf, locationSource, partSource, refItem, savedChoices } from '../../ui/pickers/sources';
import { VendorOrders } from '../purchaseorders/VendorOrders';
import { ContactList } from './contacts';

const kind: Kind = { entity: 'vendor', name: 'Vendor', path: '/vendors', resource: 'vendors' };
const tile = (v: Vendor, size = 48) => <IconTile icon={Store} text={initials(v.name)} colour={v.colour} src={v.pictures[0]?.thumbnailUrl} size={size} />;
const contactCount = ({ contacts: { length } }: Vendor) => (length === 0 ? 'No contacts' : length === 1 ? '1 contact' : `${length} contacts`);

export const vendorList: ListConfig<Vendor> = {
  title: 'Vendors',
  noun: 'vendors',
  path: kind.path,
  resource: kind.resource,
  icon: Store,
  create: { label: 'New Vendor', needs: 'vendor.create' },
  filters: [
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
    { field: 'part', label: 'Part', icon: Cog, source: partSource },
    { field: 'types', label: 'Vendor Types', icon: Tag, shown: true, source: savedChoices('vendor_types') },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  row: (v) => <>{tile(v)}<span className="min-w-0 flex-1 truncate">{v.name}</span><span className="text-[13px] text-muted">{contactCount(v)}</span></>,
  columns: [
    { key: 'name', label: 'Name', sort: 'name', render: (v) => <>{tile(v, 28)}<span className="truncate">{v.name}</span></> },
    { key: 'types', label: 'Vendor Types', width: 200, render: (v) => v.types.join(', ') },
    { key: 'contacts', label: 'Contacts', width: 220, render: (v) => v.contacts.map((c) => c.name || c.email || c.phone).join(', ') },
    { key: 'locations', label: 'Locations', width: 220, render: (v) => v.locations.map((l) => l.name).join(', ') },
    { key: 'assets', label: 'Assets', width: 220, render: (v) => v.assets.map((a) => a.name).join(', ') },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (v) => <OnDay at={v.createdAt} /> },
  ],
};

function VendorDetail({ record }: { record: Vendor }) {
  const may = useMay();
  const client = useQueryClient();
  const [deleting, setDeleting] = useState(false);
  const canSeeParts = useCan('part.view');
  const canEdit = may('vendor', 'edit', record);
  const saveContacts = async (contacts: VendorContact[]) => {
    try {
      const saved = await api<Vendor>(`/vendors/${record.id}`, { method: 'PATCH', body: { version: record.version, contacts } });
      client.setQueryData(recordQuery(kind, record.id).queryKey, saved);
    } finally {
      // Also after a refusal, so a list someone else changed is shown as it now is.
      refresh(client, 'vendor');
    }
  };
  return (
    <Detail
      title={record.name}
      editPath={canEdit ? `/vendors/${record.id}/edit` : undefined}
      newWorkOrder={{ vendors: [{ id: record.id, name: record.name }] }}
      menu={may('vendor', 'delete', record) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
    >
      <LongText title="Description" text={record.description} />
      <Section title="Contact List"><ContactList contacts={record.contacts} onChange={canEdit ? saveContacts : undefined} /></Section>
      <Facts items={[['Vendor Types', record.types.join(', ')], ['Locations', refLinks('/locations', record.locations)], ['Assets', refLinks('/assets', record.assets)], ['Parts', canSeeParts && refLinks('/parts', record.parts)]]} />
      <Pictures pictures={record.pictures} />
      <Files files={record.files} />
      <CreatedBy record={record} />
      <VendorOrders vendor={record} />
      <WorkOrderHistory subject="vendor" id={record.id} />
      <DeleteDialog kind={kind} record={record} open={deleting} onClose={() => setDeleting(false)} />
    </Detail>
  );
}

const valuesOf = (v?: Vendor) => ({
  name: v?.name ?? '',
  pictures: v?.pictures ?? [],
  colour: v?.colour ?? 'green',
  description: v?.description ?? '',
  contacts: v?.contacts ?? [],
  files: v?.files ?? [],
  locations: v?.locations.map(refItem) ?? [],
  assets: v?.assets.map(refItem) ?? [],
  parts: v?.parts.map(refItem) ?? [],
  types: v?.types ?? [],
});

function VendorForm({ record }: { record?: Vendor }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const canSeeParts = useCan('part.view');
  const form = useRecordForm({
    start: valuesOf(record),
    version: record?.version,
    labels: { name: 'Name', pictures: 'Pictures', colour: 'Vendor Color', description: 'Description', contacts: 'Contact List', files: 'Files', locations: 'Locations', assets: 'Assets', parts: 'Parts', types: 'Vendor Types' },
    toInput: ({ locations, assets, parts, pictures, files, ...rest }) => ({ ...rest, ...(canSeeParts ? { partIds: idsOf(parts) } : {}), locationIds: idsOf(locations), assetIds: idsOf(assets), pictures: idsOf(pictures), files: idsOf(files) }),
    schema: createVendor,
    save: (body) => api<Vendor>(record ? `/vendors/${record.id}` : '/vendors', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const v = await api<Vendor>(`/vendors/${record!.id}`);
      return { values: valuesOf(v), version: v.version };
    },
    onSaved: useSaved(kind, !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Vendor' : 'New Vendor'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/vendors/${record.id}` : '/vendors'))}>
      <TitleInput label="Name" placeholder="Enter Vendor Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <FilePicker label="Pictures" hideLabel kind="pictures" value={v.pictures} onChange={(x) => set('pictures', x)} error={e.pictures} />
      <ColourPicker label="Vendor Color" value={v.colour} onChange={(x) => set('colour', x)} />
      <TextArea label="Description" placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <div className="flex flex-col gap-2"><span className="font-semibold">Contact List</span><ContactList contacts={v.contacts} onChange={(x) => set('contacts', x)} /></div>
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
      <RecordPicker label="Locations" source={locationSource} multiple value={v.locations} onChange={(x) => set('locations', x)} error={e.locationIds} />
      <RecordPicker label="Assets" source={assetSource} multiple value={v.assets} onChange={(x) => set('assets', x)} error={e.assetIds} />
      {canSeeParts && <RecordPicker label="Parts" source={partSource} multiple value={v.parts} onChange={(x) => set('parts', x)} error={e.partIds} />}
      <TypesInput label="Vendor Types" kind="vendor_types" value={v.types} onChange={(x) => set('types', x)} error={e.types} />
    </RecordForm>
  );
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Vendor> key={id} editing={edit} kind={kind} id={id} icon={Store}>{(record) => (edit ? <VendorForm record={record} /> : <VendorDetail record={record} />)}</Loaded>;
}

export const vendorRoutes: RouteObject = {
  path: kind.path,
  element: <ListPage key={kind.path} config={vendorList} />,
  children: [{ path: 'create', element: <VendorForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
