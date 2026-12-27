import { CalendarClock, Gauge, MapPin, Network, Ruler } from 'lucide-react';
import { type RouteObject, useParams } from 'react-router';
import type { Meter } from '@shared/contracts/meter';
import { inWords, valueText } from '@shared/meters';
import { useFormat } from '../../format';
import { Loaded, OnDay } from '../../ui/detail/Detail';
import { type ListConfig, ListPage } from '../../ui/listpage/ListPage';
import { assetSource, choices, locationSource, savedChoices } from '../../ui/pickers/sources';
import { meterKind, meterTile, ReadingOverdue } from './common';
import { MeterDetail } from './MeterDetail';
import { MeterForm } from './MeterForm';

const OnDate = ({ date }: { date: string }) => <>{useFormat().day(date)}</>;

export const meterList: ListConfig<Meter> = {
  title: 'Meters',
  noun: 'meters',
  path: meterKind.path,
  resource: meterKind.resource,
  icon: Gauge,
  create: { label: 'New Meter', needs: 'meter.create' },
  savedPage: 'meters',
  filters: [
    { field: 'asset', label: 'Asset', icon: Network, shown: true, source: assetSource },
    { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
    { field: 'overdue', label: 'Reading Overdue', icon: CalendarClock, shown: true, kind: 'one', source: choices([{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]) },
    { field: 'unit', label: 'Measurement Unit', icon: Ruler, source: savedChoices('meter_units') },
  ],
  sorts: [{ value: 'name', label: 'Name' }, { value: 'nextDue', label: 'Next Reading' }, { value: 'lastAt', label: 'Last Reading' }, { value: 'createdAt', label: 'Created On' }, { value: 'updatedAt', label: 'Last Updated' }],
  row: (m) => (
    <>
      {meterTile(m)}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate">{m.name}</span>
        <span className="text-[13px] text-muted">{m.last ? valueText(m.last.value, m.unit) : 'No reading yet'}</span>
        {m.asset && <span className="flex items-center gap-1 text-[13px] text-muted"><Network size={14} className="shrink-0 text-accent" aria-hidden /><span className="truncate">{m.asset.name}</span></span>}
        {m.location && <span className="flex items-center gap-1 text-[13px] text-muted"><MapPin size={14} className="shrink-0 text-accent" aria-hidden /><span className="truncate">At {m.location.name}</span></span>}
      </span>
      {m.overdue && <span className="self-start"><ReadingOverdue /></span>}
    </>
  ),
  columns: [
    { key: 'name', label: 'Name', sort: 'name', render: (m) => <>{meterTile(m, 28)}<span className="truncate">{m.name}</span></> },
    { key: 'last', label: 'Last Reading', width: 160, render: (m) => m.last && valueText(m.last.value, m.unit) },
    { key: 'lastAt', label: 'Read On', sort: 'lastAt', width: 130, render: (m) => m.last && <OnDay at={m.last.at} /> },
    { key: 'nextDue', label: 'Next Reading', sort: 'nextDue', width: 140, render: (m) => m.nextDue && <OnDate date={m.nextDue} /> },
    { key: 'overdue', label: 'Reading Overdue', width: 170, render: (m) => m.overdue && <ReadingOverdue /> },
    { key: 'asset', label: 'Asset', width: 200, render: (m) => m.asset?.name },
    { key: 'location', label: 'Location', width: 200, render: (m) => m.location?.name },
    { key: 'frequency', label: 'Reading Frequency', width: 170, render: (m) => m.frequency && inWords(m.frequency) },
    { key: 'createdAt', label: 'Created On', sort: 'createdAt', render: (m) => <OnDay at={m.createdAt} /> },
  ],
};

function One({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  return <Loaded<Meter> key={id} editing={edit} kind={meterKind} id={id} icon={Gauge}>{(record) => (edit ? <MeterForm record={record} /> : <MeterDetail record={record} />)}</Loaded>;
}

export const meterRoutes: RouteObject = {
  path: meterKind.path,
  element: <ListPage key={meterKind.path} config={meterList} />,
  children: [{ path: 'create', element: <MeterForm /> }, { path: ':id', element: <One /> }, { path: ':id/edit', element: <One edit /> }],
};
