import { useQueryClient } from '@tanstack/react-query';
import { Building2, Link2, MapPin, Network, Trash2 } from 'lucide-react';
import { type SetStateAction, useState } from 'react';
import { type RouteObject, useNavigate, useParams } from 'react-router';
import type { FileRef } from '@shared/contracts/common';
import { createCustomer, type Customer } from '@shared/contracts/customer';
import { portalPath } from '@shared/contracts/portal';
import type { VendorContact } from '@shared/contracts/vendor';
import { api, refresh, useCan } from '../../api';
import { Checkbox, TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CreatedBy, Detail, Facts, Files, Loaded, LongText, OnDay, Pictures, refLinks, Section } from '../../ui/detail/Detail';
import { type Kind, recordQuery, useMay, useSaved } from '../../ui/detail/record';
import { WorkOrderHistory } from '../../ui/detail/WorkOrderHistory';
import { IconTile } from '../../ui/display';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { useKeepList } from '../../ui/listpage/state';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, idsOf, locationSource, refItem } from '../../ui/pickers/sources';
import { ContactList } from '../vendors/contacts';

const kind: Kind = { entity: 'customer', name: 'Customer', path: '/customers', resource: 'customers' };
const tile = (c: Customer, size = 48) => <IconTile icon={Building2} src={c.pictures[0]?.thumbnailUrl} size={size} />;
const placeCount = ({ locations: { length } }: Customer) => (length === 0 ? 'No locations' : length === 1 ? '1 location' : `${length} locations`);

export const customerList: ListConfig<Customer> = {
  title: 'Customers',
  noun: 'customers',
  path: kind.path,
  resource: kind.resource,
  icon: Building2,
  create: { label: 'New Customer', needs: 'customer.create' },
  savedPage: 'customers',
  filters: [
    { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  row: (c) => <>{tile(c)}<span className="min-w-0 flex-1 truncate">{c.name}</span><span className="text-[13px] text-muted">{placeCount(c)}</span></>,
  columns: [
    { key: 'name', label: 'Name', sort: 'name', render: (c) => <>{tile(c, 28)}<span className="truncate">{c.name}</span></> },
    { key: 'contacts', label: 'Contacts', width: 220, render: (c) => c.contacts.map((p) => p.name || p.email || p.phone).join(', ') },
    { key: 'locations', label: 'Locations', width: 240, render: (c) => c.locations.map((l) => l.name).join(', ') },
    { key: 'assets', label: 'Assets', width: 240, render: (c) => c.assets.map((a) => a.name).join(', ') },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (c) => <OnDay at={c.createdAt} /> },
  ],
};

function CustomerDetail({ record }: { record: Customer }) {
  const may = useMay();
  const client = useQueryClient();
  const [deleting, setDeleting] = useState(false);
  const canEdit = may('customer', 'edit', record);
  const saveContacts = async (contacts: VendorContact[]) => {
    try {
      const saved = await api<Customer>(`/customers/${record.id}`, { method: 'PATCH', body: { version: record.version, contacts } });
      client.setQueryData(recordQuery(kind, record.id).queryKey, saved);
    } finally {
      // Also after a refusal, so a list someone else changed is shown as it now is.
      refresh(client, 'customer');
    }
  };
  const only = record.locations.length === 1 ? { location: refItem(record.locations[0]!) } : {};
  return (
    <Detail
      title={record.name}
      editPath={canEdit ? `/customers/${record.id}/edit` : undefined}
      newWorkOrder={{ customer: { id: record.id, name: record.name }, ...only }}
      menu={may('customer', 'delete', record) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}
    >
      <LongText title="Notes" text={record.notes} />
      <Section title="Contacts"><ContactList of="customer" contacts={record.contacts} onChange={canEdit ? saveContacts : undefined} /></Section>
      <Facts items={[['Locations', refLinks('/locations', record.locations)], ['Assets', refLinks('/assets', record.assets)]]} />
      {record.portals.length > 0 && (
        <Section title="Request Portals">
          <ul className="flex flex-col gap-2">
            {record.portals.map((p) => (
              <li key={p.id} className="flex items-center gap-2"><Link2 size={16} className="shrink-0 text-muted" aria-hidden />
                {p.enabled ? <a href={portalPath(p.token)} target="_blank" rel="noreferrer" className="wrap-anywhere text-accent hover:underline">{p.name}</a> : <span className="text-muted">{p.name} (closed)</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Pictures pictures={record.pictures} />
      <Files files={record.files} />
      <CreatedBy record={record} />
      <WorkOrderHistory subject="customer" id={record.id} />
      <DeleteDialog kind={kind} record={record} open={deleting} onClose={() => setDeleting(false)} description="Their locations, assets and work orders stay. Their request portals are closed." />
    </Detail>
  );
}

const valuesOf = (c?: Customer) => ({
  name: c?.name ?? '',
  pictures: c?.pictures ?? [],
  notes: c?.notes ?? '',
  locations: c?.locations.map(refItem) ?? [],
  newLocation: false,
  contacts: c?.contacts ?? [],
  files: c?.files ?? [],
  portal: false,
});

function CustomerForm({ record }: { record?: Customer }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const canAddLocation = useCan('location.create');
  const canAddPortal = useCan('portal.manage');
  const form = useRecordForm({
    start: valuesOf(record),
    version: record?.version,
    labels: { name: 'Name', pictures: 'Thumbnail', notes: 'Notes', locations: 'Locations', contacts: 'Contacts', files: 'Files' },
    toInput: ({ locations, pictures, files, newLocation, portal, ...rest }) => ({ ...rest, ...(record ? {} : { newLocation, portal }), locationIds: idsOf(locations), pictures: idsOf(pictures), files: idsOf(files) }),

    schema: createCustomer,
    save: (body) => api<Customer>(record ? `/customers/${record.id}` : '/customers', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const c = await api<Customer>(`/customers/${record!.id}`);
      return { values: valuesOf(c), version: c.version };
    },
    onSaved: useSaved(kind, !record),
  });
  const { values: v, set, errors: e } = form;
  const setThumbnail = (next: SetStateAction<FileRef[]>) => set('pictures', (old) => (typeof next === 'function' ? next(old) : next).slice(-1));
  return (
    <RecordForm form={form} title={record ? 'Edit Customer' : 'New Customer'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/customers/${record.id}` : '/customers'))}>
      <TitleInput label="Name" placeholder="Enter Customer Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <FilePicker label="Thumbnail" kind="pictures" value={v.pictures} onChange={setThumbnail} error={e.pictures} />
      <TextArea label="Notes" placeholder="Add notes" value={v.notes} onChange={(x) => set('notes', x)} error={e.notes} />
      <div className="flex flex-col gap-3">
        <RecordPicker label="Locations" source={locationSource} multiple mustChoose={!v.newLocation} value={v.locations} onChange={(x) => set('locations', x)} error={e.locationIds} />
        {!record && canAddLocation && <Checkbox label="Create a new location with the customer’s name" checked={v.newLocation} onChange={(x) => set('newLocation', x)} />}
      </div>
      <div className="flex flex-col gap-2"><span className="font-semibold">Contacts</span><ContactList of="customer" contacts={v.contacts} onChange={(x) => set('contacts', x)} /></div>
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
      {!record && canAddPortal && <Checkbox label="Create a public request portal for this customer" checked={v.portal} onChange={(x) => set('portal', x)} />}
    </RecordForm>
  );
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Customer> key={id} editing={edit} kind={kind} id={id} icon={Building2}>{(record) => (edit ? <CustomerForm record={record} /> : <CustomerDetail record={record} />)}</Loaded>;
}

export const customerRoutes: RouteObject = {
  path: kind.path,
  element: <ListPage key={kind.path} config={customerList} />,
  children: [{ path: 'create', element: <CustomerForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
