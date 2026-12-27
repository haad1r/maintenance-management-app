import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { Link } from 'react-router';
import type { AssetHealth } from '@shared/contracts/report';
import type { Filter } from '@shared/filters';
import type { Range } from '@shared/reports';
import { api } from '../../api';
import { useFormat, useMoney } from '../../format';
import { BarChart } from '../../ui/charts/BarChart';
import { LineChart } from '../../ui/charts/LineChart';
import { ErrorState, Skeleton } from '../../ui/display';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { useListState } from '../../ui/listpage/state';
import { assetList } from '../assets';
import { AssetStatusBadge, CRITICALITY } from '../assets/status';
import { BuildReport } from './BuildReport';
import { Card, ExportMenu, Hint, ReportPage } from './common';
import { RangePicker } from './RangePicker';
import { NoData, percent, type SortColumn, SortTable } from './ReportView';
import { download, useRange } from './state';

const FILTERS = assetList.filters;
const hours = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} h`);
const round = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
const UNPLANNED = { key: 'unplanned', label: 'Unplanned', colour: 'var(--color-danger)' };
const PLANNED = { key: 'planned', label: 'Planned', colour: 'var(--color-accent)' };

const useHealth = (range: Range, filter: Filter[]) => {
  const search = new URLSearchParams({ range: JSON.stringify(range), filter: JSON.stringify(filter) });
  return useQuery({ queryKey: ['reports', 'health', String(search)], queryFn: () => api<AssetHealth>(`/reports/health?${search}`), placeholderData: keepPreviousData });
};

const Tile = ({ label, note, dot, children }: { label: string; note?: string; dot?: string; children: ReactNode }) => (
  <div className="flex-1 rounded border border-line bg-white p-4">
    <dt className="pb-2">{label}{note && <span className="text-[13px]"> ({note})</span>}</dt>
    <dd className="flex items-center gap-2 text-lg font-semibold">{dot && <span className="size-2.5 rounded-full" style={{ background: dot }} />}{children}</dd>
  </div>
);

function Problems({ data }: { data: AssetHealth }) {
  const money = useMoney();
  const { assets } = data;
  const at = (i: number) => assets[i]!;
  const order = ['normal', 'important', 'critical'];
  const columns: SortColumn[] = [
    { key: 'name', label: 'Asset Name', value: (i) => at(i).name.toLowerCase(), show: (i) => <Link to={`/assets/${at(i).id}`} className="text-primary hover:underline">{at(i).name}</Link> },
    { key: 'status', label: 'Status', value: (i) => at(i).status.status, show: (i) => <AssetStatusBadge status={at(i).status} /> },
    { key: 'importance', label: 'Importance', value: (i) => (at(i).criticality ? order.indexOf(at(i).criticality!) : null), show: (i) => (at(i).criticality ? CRITICALITY[at(i).criticality!] : '—') },
    { key: 'location', label: 'Location', value: (i) => at(i).location?.name.toLowerCase() ?? null, show: (i) => at(i).location?.name ?? '—' },
    { key: 'types', label: 'Asset Types', value: (i) => at(i).types.join(', ').toLowerCase() || null, show: (i) => at(i).types.join(', ') || '—' },
    { key: 'unplanned', label: 'Unplanned Downtime', value: (i) => at(i).unplanned, show: (i) => hours(at(i).unplanned) },
    { key: 'failures', label: 'Failures', value: (i) => at(i).failures, show: (i) => at(i).failures },
    { key: 'availability', label: 'Availability', value: (i) => at(i).availability, show: (i) => percent(at(i).availability) },
    ...(assets[0]!.labourCents === null ? [] : [
      { key: 'labour', label: 'Labor Cost', value: (i: number) => at(i).labourCents, show: (i: number) => money(at(i).labourCents!) },
      { key: 'parts', label: 'Parts Cost', value: (i: number) => at(i).partsCents, show: (i: number) => money(at(i).partsCents!) },
    ]),
  ];
  return <div className="max-h-[520px] overflow-y-auto print:max-h-none"><SortTable label="Most Problematic Assets" columns={columns} keys={assets.map((a) => a.id)} /></div>;
}

export function Health() {
  const state = useListState({ key: 'assethealth', filters: FILTERS, sorts: [], defaultSort: '', views: ['report'] });
  const { range, setRange } = useRange();
  const { day, dateTime } = useFormat();
  const { data, error, refetch } = useHealth(range, state.filters);
  const points = data?.points.map((p) => ({ key: p.start, label: day(p.start), heading: data.step === 'day' ? day(p.start) : `From ${day(p.start)}`, values: { availability: p.availability } })) ?? [];
  const down = data?.assets.filter((a) => a.planned + a.unplanned > 0).slice(0, 10) ?? [];
  const exportShown = () => download('Asset health', [
    ['Asset Name', 'Importance', 'Location', 'Asset Types', 'Availability (%)', 'Unplanned Downtime (hours)', 'Planned Downtime (hours)', 'Failures', ...(data!.assets[0]?.labourCents === null ? [] : ['Labor Cost', 'Parts Cost'])],
    ...data!.assets.map((a) => [a.name, a.criticality && CRITICALITY[a.criticality], a.location?.name ?? null, a.types.join(', '), round(a.availability), round(a.unplanned), round(a.planned), a.failures, ...(a.labourCents === null ? [] : [a.labourCents / 100, a.partsCents! / 100])]),
  ]);
  return (
    <ReportPage title="Asset Health" beside={<RangePicker value={range} onChange={setRange} />} filters={<FilterBar defs={FILTERS} state={state} savedPage="assethealth" />} action={<><ExportMenu disabled={!data} onCsv={exportShown} /><BuildReport /></>}>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : (
        <div className="flex flex-col gap-4">
          <section aria-label="Current Status" className="flex items-stretch gap-3 rounded border border-line bg-row p-4 max-md:flex-col">
            <div className="w-44 shrink-0 max-md:w-full"><h2 className="font-semibold">Current Status</h2><p className="pt-1 text-[13px] text-muted">Last Updated:<br />{dateTime(data.at)}</p></div>
            <dl className="flex flex-1 gap-3 max-md:grid max-md:grid-cols-2">
              <Tile label="Asset Availability" note="Last 30 Days">{data.last30Days === null ? 'No data' : percent(data.last30Days)}</Tile>
              <Tile label="Online" dot="var(--color-ok)">{data.now.online}</Tile>
              <Tile label="Offline" note="Unplanned" dot="var(--color-danger)">{data.now.unplanned}</Tile>
              <Tile label="Offline" note="Planned" dot="var(--color-accent)">{data.now.planned}</Tile>
            </dl>
          </section>
          <Card title="Most Problematic Assets" hint={<Hint title="Most Problematic Assets" text="Those with the most unplanned downtime in this period come first. A failure is an unplanned downtime that began in it." />}>
            {data.assets.length ? <Problems data={data} /> : <NoData />}
          </Card>
          <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
            <Card title="Unplanned vs Planned Downtime" hint={<Hint title="Unplanned vs Planned Downtime" text="Hours offline in this period, for the ten assets with the most unplanned downtime." />}>
              {down.length ? <BarChart label="Unplanned vs Planned Downtime" series={[UNPLANNED, PLANNED]} format={hours} rows={down.map((a) => ({ key: a.id, name: a.name, values: { unplanned: a.unplanned, planned: a.planned } }))} /> : <NoData />}
            </Card>
            <Card title="Unplanned Downtime Reasons" hint={<Hint title="Unplanned Downtime Reasons" text="Hours of unplanned downtime for each reason given." />}>
              {data.reasons.length ? <BarChart label="Unplanned Downtime Reasons" series={[{ ...UNPLANNED, label: 'Unplanned hours' }]} format={hours} rows={data.reasons.slice(0, 10).map((r) => ({ key: r.reason ?? '', name: r.reason ?? 'No reason given', values: { unplanned: r.hours } }))} /> : <NoData />}
            </Card>
            <Card title="Asset Availability" hint={<Hint title="Asset Availability" text="Time online as a share of the time online and offline. Time set to Do Not Track does not count." />}>
              <p className="text-center text-[26px] font-semibold">{percent(data.totals.availability)}</p>
              <LineChart label={`Asset availability by ${data.step}`} legend={false} series={[{ key: 'availability', label: 'Available', colour: 'var(--color-ok)' }]} top={100} format={(n) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`} points={points} />
            </Card>
            <Card title="Failures and Repairs" hint={<Hint title="Failures and Repairs" text="Mean Time Between Failures is the time online for each failure. Mean Time to Repair is how long unplanned downtimes that ended in this period lasted." />}>
              <dl className="grid flex-1 grid-cols-3 content-center gap-6 text-center max-md:gap-3">
                {([['Failures', String(data.totals.failures)], ['Mean Time Between Failures', hours(data.totals.mtbf)], ['Mean Time to Repair', hours(data.totals.mttr)]] as const).map(([label, value]) => (
                  <div key={label} className="flex flex-col-reverse gap-1.5"><dt className="text-[13px] text-muted">{label}</dt><dd className="text-[26px] leading-8 font-semibold">{value}</dd></div>
                ))}
              </dl>
            </Card>
          </div>
        </div>
      )}
    </ReportPage>
  );
}
