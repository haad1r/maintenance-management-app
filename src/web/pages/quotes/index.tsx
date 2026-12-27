import { Building2, Tag, User } from 'lucide-react';
import { useMemo } from 'react';
import { type RouteObject, useParams } from 'react-router';
import type { Quote } from '@shared/contracts/quote';
import type { Permission } from '@shared/permissions';
import { useMe } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { IconTile } from '../../ui/display';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import type { FilterDef } from '../../ui/listpage/state';
import { choices, customerSource, personSource } from '../../ui/pickers/sources';
import { QUOTE_STATUS, QuoteBadge, QuoteIcon, quoteKind } from './common';
import { QuoteDetail } from './QuoteDetail';
import { QuoteForm } from './QuoteForm';

const Money = ({ cents }: { cents: number }) => <>{useMoney()(cents)}</>;
const Day = ({ date }: { date: string }) => <>{useFormat().day(date)}</>;

/** The records to choose from need permission to see them. */
const FILTERS: (FilterDef & { needs?: Permission })[] = [
  { field: 'status', label: 'Status', icon: Tag, shown: true, source: choices(Object.entries(QUOTE_STATUS).map(([value, { label }]) => ({ value, label }))) },
  { field: 'customer', label: 'Customer', icon: Building2, shown: true, source: customerSource, needs: 'customer.view' },
  { field: 'creator', label: 'Created By', icon: User, shown: true, source: personSource, needs: 'people.view' },
];

const quoteList: Omit<ListConfig<Quote>, 'filters'> = {
  title: 'Quotes',
  noun: 'quotes',
  path: quoteKind.path,
  resource: quoteKind.resource,
  icon: QuoteIcon,
  create: { label: 'New Quote', needs: 'quote.create' },
  savedPage: 'quotes',
  sorts: [{ value: 'number', label: 'Number' }, { value: 'title', label: 'Title' }, { value: 'validUntil', label: 'Valid Until' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  newestFirst: true,
  row: (q) => (
    <>
      <IconTile icon={QuoteIcon} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate">{q.title}</span>
        <span className="flex items-center gap-2 text-[13px] text-muted">#{q.number}<span className="truncate">{q.customer.name}</span></span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1"><QuoteBadge status={q.status} /><span className="text-[13px] text-muted tabular-nums"><Money cents={q.totalCents} /></span></span>
    </>
  ),
  columns: [
    { key: 'number', label: 'Number', sort: 'number', width: 110, render: (q) => `#${q.number}` },
    { key: 'title', label: 'Title', sort: 'title', render: (q) => <span className="truncate">{q.title}</span> },
    { key: 'status', label: 'Status', width: 140, render: (q) => <QuoteBadge status={q.status} /> },
    { key: 'customer', label: 'Customer', width: 200, render: (q) => q.customer.name },
    { key: 'total', label: 'Total', width: 130, render: (q) => <Money cents={q.totalCents} /> },
    { key: 'validUntil', label: 'Valid Until', sort: 'validUntil', width: 130, render: (q) => q.validUntil && <Day date={q.validUntil} /> },
    { key: 'workOrder', label: 'Work Order', width: 120, render: (q) => q.workOrder && `#${q.workOrder.number}` },
    { key: 'createdBy', label: 'Created By', width: 180, render: (q) => q.createdBy?.name },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (q) => <OnDay at={q.createdAt} /> },
  ],
};

function Quotes() {
  const { permissions } = useMe();
  const config = useMemo(() => ({ ...quoteList, filters: FILTERS.filter((f) => !f.needs || permissions.includes(f.needs)) }), [permissions]);
  return <ListPage config={config} />;
}

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Quote> key={id} editing={edit} kind={quoteKind} id={id} icon={QuoteIcon}>{(record) => (edit ? <QuoteForm record={record} /> : <QuoteDetail record={record} />)}</Loaded>;
}

export const quoteRoutes: RouteObject = {
  path: quoteKind.path,
  element: <Quotes />,
  children: [{ path: 'create', element: <QuoteForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
