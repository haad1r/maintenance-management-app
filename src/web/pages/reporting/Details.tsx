import { type Split, SPLITS, splitsFor } from '@shared/reports';
import { RadioGroup, Select } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { useListParams } from '../../ui/listpage/state';
import { FILTERS } from '../workorders/config';
import { AddToDashboard } from './AddToDashboard';
import { BuildReport } from './BuildReport';
import { Card, ExportMenu, Hint, Ignored, ReportPage, useReportFilters, useReports } from './common';
import { RangePicker } from './RangePicker';
import { ReportTable, TimeChart, Totals } from './ReportView';
import { download, reportRows, useRange, useReport } from './state';

/** One report with everything behind it: its figures over time, and for each team, person, asset and so on. */
export function Details() {
  const state = useReportFilters();
  const { range, setRange } = useRange();
  const [params, change] = useListParams();
  const reports = useReports();
  const report = reports.find((r) => r.key === params.get('report')) ?? reports[0]!;
  const splits = splitsFor(report.measures).filter((s) => s !== 'time');
  const by = splits.find((s) => s === params.get('by')) ?? splits[0]!;
  const ask = { measures: report.measures, range, filter: state.filters };
  const overTime = useReport({ ...ask, by: 'time' });
  const grouped = useReport({ ...ask, by });
  // While others load, the old figures would stand under the wrong heading.
  const ready = (d: typeof overTime.data) => (d && report.measures.every((m) => m in d.totals) ? d : undefined);
  const time = ready(overTime.data);
  const rows = grouped.isPlaceholderData ? undefined : grouped.data;
  const error = overTime.error ?? grouped.error;
  const exportShown = () => download(report.title, [...reportRows(report.title, SPLITS[by], report.measures, rows!), [], ...reportRows(report.title, 'From', report.measures, time!)]);
  return (
    <ReportPage title="Reporting Details" beside={<RangePicker value={range} onChange={setRange} />} filters={<FilterBar defs={FILTERS} state={state} savedPage="reports" />}
      action={<><ExportMenu disabled={!rows || !time} onCsv={exportShown} /><BuildReport /></>}>
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-2 max-md:flex-wrap">
          <h2 className="text-lg font-semibold">{report.title}</h2>
          {report.hint && <Hint title={report.title} text={report.hint} />}
          <div className="ml-auto w-80 max-md:w-full print:hidden">
            <Select hideLabel label="Report" value={report.key} onChange={(key) => change((p) => p.set('report', key))} options={reports.map((r) => ({ value: r.key, label: r.title }))} />
          </div>
        </div>
        {error ? <ErrorState error={error} onRetry={() => (void overTime.refetch(), void grouped.refetch())} /> : (
          <>
            <Card title="Over Time" action={<AddToDashboard card={{ ...ask, title: report.title, by: 'time', show: 'line' }} />}>
              {time ? (
                <div className="grid grid-cols-[2fr_3fr] items-center gap-6 max-md:grid-cols-1">
                  <Totals narrow measures={report.measures} totals={time.totals} ratio={report.ratio} />
                  <TimeChart title={report.title} measures={report.measures} data={time} />
                </div>
              ) : <Skeleton rows={3} />}
              {time && <Ignored fields={time.ignored} />}
            </Card>
            <div className="flex items-center gap-4 max-md:flex-wrap max-md:gap-2 print:hidden">
              <span className="font-semibold">Grouped by:</span>
              <RadioGroup<Split> compact label="Grouped by" value={by} onChange={(v) => change((p) => p.set('by', v))} options={splits.map((s) => ({ value: s, label: SPLITS[s] }))} />
            </div>
            <Card title={`By ${SPLITS[by]}`} action={<AddToDashboard card={{ ...ask, title: `${report.title} by ${SPLITS[by]}`, by, show: 'table' }} />}>
              {rows ? <ReportTable key={`${report.key} ${by}`} title={`${report.title} by ${SPLITS[by]}`} measures={report.measures} data={rows} by={by} ratio={report.ratio} /> : <Skeleton rows={3} />}
            </Card>
          </>
        )}
      </div>
    </ReportPage>
  );
}
