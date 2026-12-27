import { CircleAlert, Cog, Store, Tag, User } from 'lucide-react';
import { useMemo } from 'react';
import { Link, type RouteObject, useParams } from 'react-router';
import type { PurchaseOrder } from '@shared/contracts/purchaseorder';
import type { Permission } from '@shared/permissions';
import { useCan, useMe } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { EmptyState, IconTile } from '../../ui/display';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import type { FilterDef } from '../../ui/listpage/state';
import { choices, partSource, personSource, vendorSource } from '../../ui/pickers/sources';
import { itemName, ORDER_STATUS, OrderBadge, OrderIcon, orderKind, useOrders } from './common';
import { OrderDetail } from './OrderDetail';
import { OrderForm } from './OrderForm';

const Money = ({ cents }: { cents: number }) => <>{useMoney()(cents)}</>;
const Day = ({ date }: { date: string }) => <>{useFormat().day(date)}</>;

/** The records to choose from need permission to see them. */
const FILTERS: (FilterDef & { needs?: Permission })[] = [
  { field: 'waitsForMe', label: 'Waits for Me', icon: CircleAlert, shown: true, kind: 'one', source: choices([{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]) },
  { field: 'status', label: 'Status', icon: Tag, shown: true, source: choices(Object.entries(ORDER_STATUS).map(([value, { label }]) => ({ value, label }))) },
  { field: 'vendor', label: 'Vendor', icon: Store, shown: true, source: vendorSource, needs: 'vendor.view' },
  { field: 'part', label: 'Part', icon: Cog, shown: true, source: partSource, needs: 'part.view' },
  { field: 'creator', label: 'Created By', icon: User, source: personSource, needs: 'people.view' },
];

const orderList: Omit<ListConfig<PurchaseOrder>, 'filters'> = {
  title: 'Purchase Orders',
  noun: 'purchase orders',
  path: orderKind.path,
  resource: orderKind.resource,
  icon: OrderIcon,
  create: { label: 'New Purchase Order', needs: 'purchaseorder.create' },
  savedPage: 'purchaseorders',
  sorts: [{ value: 'number', label: 'Number' }, { value: 'title', label: 'Title' }, { value: 'dueDate', label: 'Due Date' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  newestFirst: true,
  row: (o) => (
    <>
      <IconTile icon={OrderIcon} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate">{o.title}</span>
        <span className="flex items-center gap-2 text-[13px] text-muted">#{o.number}{o.vendor && <span className="truncate">{o.vendor.name}</span>}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1"><OrderBadge status={o.status} />{o.totalCents !== null && <span className="text-[13px] text-muted tabular-nums"><Money cents={o.totalCents} /></span>}</span>
    </>
  ),
  columns: [
    { key: 'number', label: 'Number', sort: 'number', width: 110, render: (o) => `#${o.number}` },
    { key: 'title', label: 'Title', sort: 'title', render: (o) => <span className="truncate">{o.title}</span> },
    { key: 'status', label: 'Status', width: 170, render: (o) => <OrderBadge status={o.status} /> },
    { key: 'vendor', label: 'Vendor', width: 180, render: (o) => o.vendor?.name },
    { key: 'items', label: 'Items', width: 240, render: (o) => o.lines.map(itemName).join(', ') },
    { key: 'total', label: 'Total', width: 130, render: (o) => o.totalCents !== null && <Money cents={o.totalCents} /> },
    { key: 'dueDate', label: 'Due Date', sort: 'dueDate', width: 130, render: (o) => o.dueDate && <Day date={o.dueDate} /> },
    { key: 'createdBy', label: 'Created By', width: 180, render: (o) => o.createdBy?.name },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (o) => <OnDay at={o.createdAt} /> },
  ],
};

function Orders() {
  const on = useOrders();
  const setsUp = useCan('org.manage');
  const { permissions } = useMe();
  const config = useMemo(() => ({ ...orderList, filters: FILTERS.filter((f) => !f.needs || permissions.includes(f.needs)) }), [permissions]);
  if (on) return <ListPage config={config} />;
  return <EmptyState icon={OrderIcon} title="Purchase orders are switched off.">{setsUp && <Link to="/settings/features" className="text-accent hover:underline">Open Features</Link>}</EmptyState>;
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<PurchaseOrder> key={id} editing={edit} kind={orderKind} id={id} icon={OrderIcon}>{(record) => (edit ? <OrderForm record={record} /> : <OrderDetail record={record} />)}</Loaded>;
}

export const purchaseOrderRoutes: RouteObject = {
  path: orderKind.path,
  element: <Orders />,
  children: [{ path: 'create', element: <OrderForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
