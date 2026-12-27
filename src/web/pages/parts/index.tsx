import { Building2, CircleAlert, Cog, MapPin, Network, Store, Tag, Users } from 'lucide-react';
import { type RouteObject, useParams } from 'react-router';
import type { Part } from '@shared/contracts/part';
import { useMoney } from '../../format';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { units } from '../../ui/form/numbers';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { assetSource, choices, locationSource, savedChoices, teamSource, vendorSource } from '../../ui/pickers/sources';
import { partKind, partTile, RestockBadge } from './common';
import { PartDetail } from './PartDetail';
import { PartForm } from './PartForm';

const Money = ({ cents }: { cents: number }) => <>{useMoney()(cents)}</>;

export const partList: ListConfig<Part> = {
  title: 'Parts',
  noun: 'parts',
  path: partKind.path,
  resource: partKind.resource,
  icon: Cog,
  create: { label: 'New Part', needs: 'part.create' },
  savedPage: 'parts',
  filters: [
    { field: 'needsRestock', label: 'Needs Restock', icon: CircleAlert, shown: true, kind: 'one', source: choices([{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]) },
    { field: 'types', label: 'Part Types', icon: Tag, shown: true, source: savedChoices('part_types') },
    { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'vendor', label: 'Vendor', icon: Store, shown: true, source: vendorSource },
    { field: 'area', label: 'Area', icon: Building2, shown: true, source: savedChoices('part_areas') },
    { field: 'team', label: 'Teams in Charge', icon: Users, source: teamSource },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'quantity', label: 'Units in Stock' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  row: (p) => (
    <>
      {partTile(p)}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{p.name}</span>
        <span className="text-[13px] text-muted">{units(p.quantity)} in stock</span>
        {p.stock.length > 0 && <span className="flex items-center gap-1 text-[13px] text-muted"><MapPin size={14} className="shrink-0 text-accent" aria-hidden /><span className="truncate">At {p.stock.map((s) => s.location.name).join(', ')}</span></span>}
      </span>
      {p.needsRestock && <span className="self-start"><RestockBadge /></span>}
    </>
  ),
  columns: [
    { key: 'name', label: 'Name', sort: 'name', render: (p) => <>{partTile(p, 28)}<span className="truncate">{p.name}</span></> },
    { key: 'quantity', label: 'Units in Stock', sort: 'quantity', width: 150, render: (p) => String(p.quantity) },
    { key: 'needsRestock', label: 'Needs Restock', width: 150, render: (p) => p.needsRestock && <RestockBadge /> },
    { key: 'locations', label: 'Locations', width: 220, render: (p) => p.stock.map((s) => s.location.name).join(', ') },
    { key: 'types', label: 'Part Types', width: 180, render: (p) => p.types.join(', ') },
    { key: 'unitCost', label: 'Unit Cost', width: 120, render: (p) => p.unitCostCents !== null && <Money cents={p.unitCostCents} /> },
    { key: 'code', label: 'QR Code/Barcode', width: 180, render: (p) => p.code },
    { key: 'assets', label: 'Assets', width: 200, render: (p) => p.assets.map((a) => a.name).join(', ') },
    { key: 'teams', label: 'Teams in Charge', width: 200, render: (p) => p.teams.map((t) => t.name).join(', ') },
    { key: 'vendors', label: 'Vendors', width: 200, render: (p) => p.vendors.map((v) => v.name).join(', ') },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (p) => <OnDay at={p.createdAt} /> },
  ],
};

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Part> key={id} editing={edit} kind={partKind} id={id} icon={Cog}>{(record) => (edit ? <PartForm record={record} /> : <PartDetail record={record} />)}</Loaded>;
}

export const partRoutes: RouteObject = {
  path: partKind.path,
  element: <ListPage key={partKind.path} config={partList} />,
  children: [{ path: 'create', element: <PartForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
