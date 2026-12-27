import { Building2, MapPin, Network, Plus, Store, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, type RouteObject, useLocation, useNavigate, useParams } from 'react-router';
import { createLocation, type Location } from '@shared/contracts/location';
import { api, useCan } from '../../api';
import { Input, TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CodeLabel, CreatedBy, Detail, Facts, Files, Loaded, LongText, OnDay, Pictures, refLinks, Section, teamList } from '../../ui/detail/Detail';
import { type Kind, type Prefill, useMay, useSaved } from '../../ui/detail/record';
import { WorkOrderHistory } from '../../ui/detail/WorkOrderHistory';
import { IconTile } from '../../ui/display';
import { CodeField } from '../../ui/form/fields';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { useKeepList } from '../../ui/listpage/state';
import { LoadMore } from '../../ui/LoadMore';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, customerSource, idsOf, locationSource, type PickItem, refItem, teamItem, teamSource, vendorSource } from '../../ui/pickers/sources';
import { usePages } from '../../ui/usePages';
import { PlansHere } from '../plans/PlansHere';
import { MetersHere } from '../meters/MetersHere';
import { PartsKeptHere } from '../parts/PartsKeptHere';

const kind: Kind = { entity: 'location', name: 'Location', path: '/locations', resource: 'locations' };
const tile = (l: Location, size = 48) => <IconTile icon={MapPin} src={l.pictures[0]?.thumbnailUrl} size={size} />;

export const locationList: ListConfig<Location> = {
  title: 'Locations',
  noun: 'locations',
  path: kind.path,
  resource: kind.resource,
  icon: MapPin,
  create: { label: 'New Location', needs: 'location.create' },
  filters: [
    { field: 'team', label: 'Teams in Charge', icon: Users, shown: true, source: teamSource },
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'vendor', label: 'Vendor', icon: Store, source: vendorSource },
    { field: 'customer', label: 'Customer', icon: Building2, source: customerSource },
    { field: 'parent', label: 'Parent Location', icon: MapPin, source: locationSource },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  tree: { source: locationSource, childCount: (l) => l.childCount, noun: 'Sub-Locations' },
  row: (l) => <>{tile(l)}<span className="min-w-0 flex-1 truncate">{l.name}</span></>,
  columns: [
    { key: 'name', label: 'Name', sort: 'name', render: (l) => <>{tile(l, 28)}<span className="truncate">{l.name}</span></> },
    { key: 'parent', label: 'Parent Location', width: 200, render: (l) => l.path.map((p) => p.name).join(' / ') },
    { key: 'children', label: 'Sub-Locations', width: 130, render: (l) => l.childCount || '' },
    { key: 'address', label: 'Address', width: 240, render: (l) => l.address },
    { key: 'teams', label: 'Teams in Charge', width: 200, render: (l) => l.teams.map((t) => t.name).join(', ') },
    { key: 'vendors', label: 'Vendors', width: 200, render: (l) => l.vendors.map((v) => v.name).join(', ') },
    { key: 'customer', label: 'Customer', width: 200, render: (l) => l.customer?.name },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (l) => <OnDay at={l.createdAt} /> },
  ],
};

function LocationDetail({ record }: { record: Location }) {
  const may = useMay();
  const canCreate = useCan('location.create');
  const navigate = useNavigate();
  const keep = useKeepList();
  const [deleting, setDeleting] = useState(false);
  const children = usePages<Location>(['locations', 'inside', record.id], '/locations', { filter: [{ field: 'parent', op: 'in', values: [record.id] }], sort: 'name:asc' }, 10, record.childCount > 0);
  const prefill: Prefill = { parent: { id: record.id, name: record.name } };
  const create = keep('/locations/create');
  return (
    <Detail
      title={record.name}
      editPath={may('location', 'edit', record) ? `/locations/${record.id}/edit` : undefined}
      newWorkOrder={{ location: { id: record.id, name: record.name } }}
      menu={[
        ...(canCreate ? [{ label: 'New Sub-Location', icon: <Plus size={16} aria-hidden />, onSelect: () => void navigate(create, { state: prefill }) }] : []),
        ...(may('location', 'delete', record) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []),
      ]}
    >
      <Facts items={[['Parent Location', refLinks('/locations', record.path)], ['Address', record.address]]} />
      <LongText title="Description" text={record.description} />
      <Section title={`Sub-Locations (${record.childCount})`}>
        {record.childCount > 0 ? (
          <div>
            <ul>{children.items.map((c) => <li key={c.id}><Link to={keep(`/locations/${c.id}`)} className="flex items-center gap-3 rounded py-2 hover:bg-row">{tile(c, 32)}{c.name}</Link></li>)}</ul>
            <LoadMore list={children} />
          </div>
        ) : canCreate && <p>Add sub elements inside this Location</p>}
        {canCreate && <Link to={create} state={prefill} className="self-start text-accent hover:underline">Create Sub-Location</Link>}
      </Section>
      <Facts items={[['Teams in Charge', teamList(record.teams)], ['Vendors', refLinks('/vendors', record.vendors)], ['Customer', record.customer && refLinks('/customers', [record.customer])]]} />
      <MetersHere field="location" id={record.id} />
      <PlansHere field="location" id={record.id} />
      <PartsKeptHere locationId={record.id} />
      <Pictures pictures={record.pictures} />
      <Files files={record.files} />
      <CodeLabel code={record.code} />
      <CreatedBy record={record} />
      <WorkOrderHistory subject="location" id={record.id} />
      <DeleteDialog kind={kind} record={record} open={deleting} onClose={() => setDeleting(false)} inside={{ count: record.childCount, noun: 'sub-locations' }} />
    </Detail>
  );
}

const valuesOf = (l?: Location, parent?: PickItem) => ({
  name: l?.name ?? '',
  pictures: l?.pictures ?? [],
  address: l?.address ?? '',
  description: l?.description ?? '',
  teams: l?.teams.map(teamItem) ?? [],
  code: l?.code ?? '',
  files: l?.files ?? [],
  vendors: l?.vendors.map(refItem) ?? [],
  customer: l?.customer ? [refItem(l.customer)] : [],
  parent: l?.parent ? [refItem(l.parent)] : !l && parent ? [parent] : [],
});

function LocationForm({ record }: { record?: Location }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const canSeeCustomers = useCan('customer.view');
  const { parent } = (useLocation().state ?? {}) as Prefill;
  const form = useRecordForm({
    start: valuesOf(record, parent),
    version: record?.version,
    labels: { name: 'Name', pictures: 'Pictures', address: 'Address', description: 'Description', teams: 'Teams in Charge', code: 'QR Code/Barcode', files: 'Files', vendors: 'Vendors', customer: 'Customer', parent: 'Parent Location' },
    toInput: ({ teams, vendors, customer, parent: above, pictures, files, ...rest }) => ({ ...rest, teamIds: idsOf(teams), vendorIds: idsOf(vendors), customerId: customer[0]?.id ?? null, parentId: above[0]?.id ?? null, pictures: idsOf(pictures), files: idsOf(files) }),
    schema: createLocation,
    save: (body) => api<Location>(record ? `/locations/${record.id}` : '/locations', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const l = await api<Location>(`/locations/${record!.id}`);
      return { values: valuesOf(l), version: l.version };
    },
    onSaved: useSaved(kind, !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Location' : 'New Location'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/locations/${record.id}` : '/locations'))}>
      <TitleInput label="Name" placeholder="Enter Location Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <FilePicker label="Pictures" hideLabel kind="pictures" value={v.pictures} onChange={(x) => set('pictures', x)} error={e.pictures} />
      <Input label="Address" placeholder="Enter address" value={v.address} onChange={(x) => set('address', x)} error={e.address} />
      <TextArea label="Description" placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <RecordPicker label="Teams in Charge" source={teamSource} multiple value={v.teams} onChange={(x) => set('teams', x)} error={e.teamIds} />
      <CodeField value={v.code} onChange={(x) => set('code', x)} error={e.code} />
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
      <RecordPicker label="Vendors" source={vendorSource} multiple value={v.vendors} onChange={(x) => set('vendors', x)} error={e.vendorIds} />
      {canSeeCustomers && <RecordPicker label="Customer" source={customerSource} value={v.customer} onChange={(x) => set('customer', x)} error={e.customerId} />}
      <RecordPicker label="Parent Location" source={locationSource} value={v.parent} onChange={(x) => set('parent', x)} error={e.parentId} />
    </RecordForm>
  );
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Location> key={id} editing={edit} kind={kind} id={id} icon={MapPin}>{(record) => (edit ? <LocationForm record={record} /> : <LocationDetail record={record} />)}</Loaded>;
}

export const locationRoutes: RouteObject = {
  path: kind.path,
  element: <ListPage key={kind.path} config={locationList} />,
  children: [{ path: 'create', element: <LocationForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
