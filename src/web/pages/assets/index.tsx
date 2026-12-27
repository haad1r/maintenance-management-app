import { Building2, ChevronRight, CircleAlert, CircleCheck, Cog, Factory, MapPin, Network, Plus, Store, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, type RouteObject, useLocation, useNavigate, useParams } from 'react-router';
import { type Asset, CRITICALITIES, createAsset } from '@shared/contracts/asset';
import { api, useCan } from '../../api';
import { Button, Input, Select, TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { CodeLabel, CreatedBy, Detail, Facts, Files, Loaded, LongText, OnDay, Pictures, refLinks, Section, teamList } from '../../ui/detail/Detail';
import { type Kind, type Prefill, useMay, useSaved } from '../../ui/detail/record';
import { WorkOrderHistory } from '../../ui/detail/WorkOrderHistory';
import { Avatar, IconTile, Tabs } from '../../ui/display';
import { CodeField, SuggestInput, TypesInput } from '../../ui/form/fields';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { useKeepList } from '../../ui/listpage/state';
import { LoadMore } from '../../ui/LoadMore';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, choices, customerSource, idsOf, locationSource, partSource, refItem, savedChoices, teamItem, teamSource, vendorSource } from '../../ui/pickers/sources';
import { usePages } from '../../ui/usePages';
import { PlansHere } from '../plans/PlansHere';
import { MetersHere } from '../meters/MetersHere';
import { CRITICALITY, ASSET_STATUS, AssetStatusBadge, DOWNTIME, StatusControl, StatusHistory } from './status';

const kind: Kind = { entity: 'asset', name: 'Asset', path: '/assets', resource: 'assets' };
const optionsOf = <T extends string>(labels: Record<T, string>) => (Object.entries(labels) as [T, string][]).map(([value, label]) => ({ value, label }));
const tile = (a: Asset, size = 48) => <IconTile icon={Network} src={a.pictures[0]?.thumbnailUrl} size={size} />;

export const assetList: ListConfig<Asset> = {
  title: 'Assets',
  noun: 'assets',
  path: kind.path,
  resource: kind.resource,
  icon: Network,
  create: { label: 'New Asset', needs: 'asset.create' },
  savedPage: 'assets',
  filters: [
    { field: 'criticality', label: 'Criticality', icon: CircleAlert, shown: true, source: choices(optionsOf(CRITICALITY)) },
    { field: 'status', label: 'Status', icon: CircleCheck, shown: true, source: choices(optionsOf(ASSET_STATUS)) },
    { field: 'downtimeReason', label: 'Downtime Reason', icon: Network, shown: true, source: savedChoices('downtime_reasons') },
    { field: 'downtimeType', label: 'Downtime Type', icon: CircleCheck, shown: true, source: choices(optionsOf(DOWNTIME)) },
    { field: 'types', label: 'Asset Types', icon: Network, shown: true, source: savedChoices('asset_types') },
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
    { field: 'parent', label: 'Parent Asset', icon: Network, source: assetSource },
    { field: 'manufacturer', label: 'Manufacturer', icon: Factory, source: savedChoices('manufacturers') },
    { field: 'part', label: 'Part', icon: Cog, source: partSource },
    { field: 'team', label: 'Teams in Charge', icon: Users, source: teamSource },
    { field: 'vendor', label: 'Vendor', icon: Store, source: vendorSource },
    { field: 'customer', label: 'Customer', icon: Building2, source: customerSource },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  tree: { source: assetSource, childCount: (a) => a.childCount, noun: 'Sub-Assets' },
  row: (a) => (
    <>
      {tile(a)}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{a.name}</span>
        {a.vendors[0] && <span className="flex items-center gap-1 text-[13px]"><Avatar name={a.vendors[0].name} src={null} size={16} /><span className="truncate">{a.vendors.map((v) => v.name).join(', ')}</span></span>}
        {a.location && <span className="flex items-center gap-1 text-[13px] text-muted"><MapPin size={14} className="shrink-0 text-accent" aria-hidden /><span className="truncate">At {a.location.name}</span></span>}
      </span>
      <span className="self-start"><AssetStatusBadge status={a.status} /></span>
    </>
  ),
  columns: [
    { key: 'name', label: 'Name', sort: 'name', render: (a) => <>{tile(a, 28)}<span className="truncate">{a.name}</span></> },
    { key: 'status', label: 'Status', width: 130, render: (a) => <AssetStatusBadge status={a.status} /> },
    { key: 'criticality', label: 'Criticality', width: 120, render: (a) => a.criticality && CRITICALITY[a.criticality] },
    { key: 'location', label: 'Location', width: 200, render: (a) => a.location?.name },
    { key: 'parent', label: 'Parent Asset', width: 200, render: (a) => a.parent?.name },
    { key: 'types', label: 'Asset Types', width: 180, render: (a) => a.types.join(', ') },
    { key: 'manufacturer', label: 'Manufacturer', width: 160, render: (a) => a.manufacturer },
    { key: 'model', label: 'Model', width: 160, render: (a) => a.model },
    { key: 'serialNumber', label: 'Serial Number', width: 160, render: (a) => a.serialNumber },
    { key: 'year', label: 'Year', width: 90, render: (a) => a.year },
    { key: 'teams', label: 'Teams in Charge', width: 200, render: (a) => a.teams.map((t) => t.name).join(', ') },
    { key: 'vendors', label: 'Vendors', width: 200, render: (a) => a.vendors.map((v) => v.name).join(', ') },
    { key: 'customer', label: 'Customer', width: 200, render: (a) => a.customer?.name },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (a) => <OnDay at={a.createdAt} /> },
  ],
};

type Tab = 'insights' | 'details' | 'history';

function AssetDetail({ record }: { record: Asset }) {
  const may = useMay();
  const canCreate = useCan('asset.create');
  const navigate = useNavigate();
  const keep = useKeepList();
  const [tab, setTab] = useState<Tab>('insights');
  const [deleting, setDeleting] = useState(false);
  const prefill: Prefill = { parent: { id: record.id, name: record.name }, ...(record.location && !record.location.deleted ? { location: refItem(record.location) } : {}) };
  const create = keep('/assets/create');
  return (
    <Detail
      title={record.name}
      subtitle={record.vendors.length > 0 && <p className="flex items-center gap-2 pt-1 text-[13px] text-muted"><Avatar name={record.vendors[0]!.name} src={null} size={24} />{record.vendors.map((v) => v.name).join(', ')}</p>}
      editPath={may('asset', 'edit', record) ? `/assets/${record.id}/edit` : undefined}
      newWorkOrder={{ asset: { id: record.id, name: record.name }, ...(record.location && !record.location.deleted ? { location: refItem(record.location) } : {}) }}
      tabs={<Tabs<Tab> label="Asset" value={tab} onChange={setTab} tabs={[{ value: 'insights', label: 'Insights' }, { value: 'details', label: 'Details' }, { value: 'history', label: 'History' }]} />}
      menu={[
        ...(canCreate ? [{ label: 'New Sub-Asset', icon: <Plus size={16} aria-hidden />, onSelect: () => void navigate(create, { state: prefill }) }] : []),
        ...(may('asset', 'delete', record) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []),
      ]}
    >
      <div role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'insights' && (
          <>
            <div className="border-b border-line px-2 pt-2 pb-6">
              <div className="flex flex-col gap-4 rounded border border-line p-4">
                <div className="flex items-center justify-between"><h3 className="font-semibold">Status</h3><Button variant="text" size="sm" onClick={() => setTab('history')}>See More<ChevronRight size={16} aria-hidden /></Button></div>
                <StatusControl asset={record} kind={kind} />
              </div>
            </div>
            <WorkOrderHistory subject="asset" id={record.id} />
          </>
        )}
        {tab === 'details' && <AssetFacts record={record} create={create} prefill={prefill} canCreate={canCreate} />}
        {tab === 'history' && <StatusHistory assetId={record.id} />}
      </div>
      <DeleteDialog kind={kind} record={record} open={deleting} onClose={() => setDeleting(false)} inside={{ count: record.childCount, noun: 'sub-assets' }} />
    </Detail>
  );
}

function AssetFacts({ record, create, prefill, canCreate }: { record: Asset; create: ReturnType<ReturnType<typeof useKeepList>>; prefill: Prefill; canCreate: boolean }) {
  const keep = useKeepList();
  const canSeeParts = useCan('part.view');
  const children = usePages<Asset>(['assets', 'inside', record.id], '/assets', { filter: [{ field: 'parent', op: 'in', values: [record.id] }], sort: 'name:asc' }, 10, record.childCount > 0);
  return (
    <>
      <Facts items={[
        ['Location', record.location && refLinks('/locations', [record.location])],
        ['Criticality', record.criticality && CRITICALITY[record.criticality]],
        ['Asset Types', record.types.join(', ')],
        ['Year', record.year],
        ['Manufacturer', record.manufacturer],
        ['Model', record.model],
        ['Serial Number', record.serialNumber],
        ['Parent Asset', refLinks('/assets', record.path)],
        ['Teams in Charge', teamList(record.teams)],
        ['Vendors', refLinks('/vendors', record.vendors)],
        ['Customer', record.customer && refLinks('/customers', [record.customer])],
        ['Parts', canSeeParts && refLinks('/parts', record.parts)],
      ]} />
      <LongText title="Description" text={record.description} />
      <Pictures pictures={record.pictures} />
      <Files files={record.files} />
      <CodeLabel code={record.code} />
      <MetersHere field="asset" id={record.id} />
      <PlansHere field="asset" id={record.id} />
      <Section title={`Sub-Assets (${record.childCount})`}>
        {record.childCount > 0 ? (
          <div>
            <ul>{children.items.map((c) => <li key={c.id}><Link to={keep(`/assets/${c.id}`)} className="flex items-center gap-3 rounded py-2 hover:bg-row">{tile(c, 32)}<span className="flex-1">{c.name}</span><AssetStatusBadge status={c.status} /></Link></li>)}</ul>
            <LoadMore list={children} />
          </div>
        ) : canCreate && <p>Add sub elements inside this Asset</p>}
        {canCreate && <Link to={create} state={prefill} className="self-start text-accent hover:underline">Create Sub-Asset</Link>}
      </Section>
      <CreatedBy record={record} />
    </>
  );
}

const valuesOf = (a?: Asset, start: Prefill = {}) => ({
  name: a?.name ?? '',
  types: a?.types ?? [],
  pictures: a?.pictures ?? [],
  files: a?.files ?? [],
  location: a ? (a.location ? [refItem(a.location)] : []) : start.location ? [start.location] : [],
  criticality: a?.criticality ?? ('none' as const),
  description: a?.description ?? '',
  year: a?.year?.toString() ?? '',
  manufacturer: a?.manufacturer ?? '',
  model: a?.model ?? '',
  serialNumber: a?.serialNumber ?? '',
  teams: a?.teams.map(teamItem) ?? [],
  code: a?.code ?? '',
  vendors: a?.vendors.map(refItem) ?? [],
  customer: a?.customer ? [refItem(a.customer)] : [],
  parts: a?.parts.map(refItem) ?? [],
  parent: a ? (a.parent ? [refItem(a.parent)] : []) : start.parent ? [start.parent] : [],
});

function AssetForm({ record }: { record?: Asset }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const canSeeCustomers = useCan('customer.view');
  const prefill = (useLocation().state ?? {}) as Prefill;
  const canSeeParts = useCan('part.view');
  const form = useRecordForm({
    start: valuesOf(record, prefill),
    version: record?.version,
    labels: {
      name: 'Name', types: 'Asset Types', pictures: 'Pictures', files: 'Files', location: 'Location', criticality: 'Criticality', description: 'Description', year: 'Year', manufacturer: 'Manufacturer',
      model: 'Model', serialNumber: 'Serial Number', teams: 'Teams in Charge', code: 'QR Code/Barcode', vendors: 'Vendors', customer: 'Customer', parts: 'Parts', parent: 'Parent Asset',
    },
    toInput: ({ location, criticality, year, teams, vendors, customer, parts, parent, pictures, files, ...rest }) => ({
      ...rest,
      ...(canSeeParts ? { partIds: idsOf(parts) } : {}),
      locationId: location[0]?.id ?? null,
      criticality: criticality === 'none' ? null : criticality,
      year: year.trim() ? Number(year) : null,
      teamIds: idsOf(teams),
      vendorIds: idsOf(vendors),
      customerId: customer[0]?.id ?? null,
      parentId: parent[0]?.id ?? null,
      pictures: idsOf(pictures),
      files: idsOf(files),
    }),
    schema: createAsset,
    save: (body) => api<Asset>(record ? `/assets/${record.id}` : '/assets', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const a = await api<Asset>(`/assets/${record!.id}`);
      return { values: valuesOf(a), version: a.version };
    },
    onSaved: useSaved(kind, !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Asset' : 'New Asset'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/assets/${record.id}` : '/assets'))}>
      <TitleInput label="Name" placeholder="Enter Asset Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <TypesInput label="Asset Types" kind="asset_types" value={v.types} onChange={(x) => set('types', x)} error={e.types} />
      <FilePicker label="Pictures" kind="pictures" value={v.pictures} onChange={(x) => set('pictures', x)} error={e.pictures} />
      <FilePicker label="Files" kind="files" value={v.files} onChange={(x) => set('files', x)} error={e.files} />
      <RecordPicker label="Location" source={locationSource} value={v.location} onChange={(x) => set('location', x)} error={e.locationId} />
      <Select label="Criticality" value={v.criticality} options={[{ value: 'none', label: 'None' }, ...optionsOf(CRITICALITY)]} onChange={(x) => set('criticality', x)} error={e.criticality} />
      <TextArea label="Description" placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <Input label="Year" placeholder="Enter year" inputMode="numeric" value={v.year} onChange={(x) => set('year', x)} error={e.year} />
      <SuggestInput kind="manufacturers" label="Manufacturer" placeholder="Enter manufacturer" value={v.manufacturer} onChange={(x) => set('manufacturer', x)} error={e.manufacturer} />
      <Input label="Model" placeholder="Enter model" value={v.model} onChange={(x) => set('model', x)} error={e.model} />
      <Input label="Serial Number" placeholder="Enter serial number" value={v.serialNumber} onChange={(x) => set('serialNumber', x)} error={e.serialNumber} />
      <RecordPicker label="Teams in Charge" source={teamSource} multiple value={v.teams} onChange={(x) => set('teams', x)} error={e.teamIds} />
      <CodeField value={v.code} onChange={(x) => set('code', x)} error={e.code} />
      <RecordPicker label="Vendors" source={vendorSource} multiple value={v.vendors} onChange={(x) => set('vendors', x)} error={e.vendorIds} />
      {canSeeCustomers && <RecordPicker label="Customer" source={customerSource} value={v.customer} onChange={(x) => set('customer', x)} error={e.customerId} />}
      {canSeeParts && <RecordPicker label="Parts" source={partSource} multiple value={v.parts} onChange={(x) => set('parts', x)} error={e.partIds} />}
      <RecordPicker label="Parent Asset" source={assetSource} value={v.parent} onChange={(x) => set('parent', x)} error={e.parentId} />
    </RecordForm>
  );
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Asset> key={id} editing={edit} kind={kind} id={id} icon={Network}>{(record) => (edit ? <AssetForm record={record} /> : <AssetDetail record={record} />)}</Loaded>;
}

export const assetRoutes: RouteObject = {
  path: kind.path,
  element: <ListPage key={kind.path} config={assetList} />,
  children: [{ path: 'create', element: <AssetForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
