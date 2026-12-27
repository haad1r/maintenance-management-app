import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { Filter } from '@shared/filters';
import type { Range, ReportDef } from '@shared/reports';
import { ErrorState, Skeleton } from '../../ui/display';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { useKeepList } from '../../ui/listpage/state';
import { FILTERS } from '../workorders/config';
import { AddToDashboard } from './AddToDashboard';
import { BuildReport } from './BuildReport';
import { Card, ExportMenu, Hint, Ignored, ReportPage, useReportFilters, useReports } from './common';
import { RangePicker } from './RangePicker';
import { TimeChart, Totals } from './ReportView';
import { useExportAll, useRange, useReport } from './state';

function ReportCard({ report, range, filter }: { report: ReportDef; range: Range; filter: Filter[] }) {
  const { data, error, refetch } = useReport({ measures: report.measures, by: 'time', range, filter });
  const details = new URLSearchParams(useKeepList()('').search);
  details.set('report', report.key);
  return (
    <Card title={<Link to={{ pathname: '/reporting/details', search: String(details) }} className="inline-flex items-center gap-1.5 text-primary hover:underline">{report.title}<ChevronRight size={16} aria-hidden /></Link>}
      hint={report.hint && <Hint title={report.title} text={report.hint} />}
      action={<AddToDashboard card={{ title: report.title, measures: report.measures, by: 'time', show: 'line', range, filter }} />}>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton rows={3} />) : (
        <>
          <Totals measures={report.measures} totals={data.totals} ratio={report.ratio} />
          <TimeChart title={report.title} measures={report.measures} data={data} wide />
          <Ignored fields={data.ignored} />
        </>
      )}
    </Card>
  );
}

export function WorkOrderReports() {
  const state = useReportFilters();
  const { range, setRange } = useRange();
  const reports = useReports();
  const all = useExportAll('Work order reports', reports.map((r) => ({ title: r.title, measures: r.measures, by: 'time', range, filter: state.filters })));
  return (
    <ReportPage title="Work Orders" beside={<RangePicker value={range} onChange={setRange} />} action={<><ExportMenu {...all} /><BuildReport /></>} filters={<FilterBar defs={FILTERS} state={state} savedPage="reports" />}>
      <div className="flex flex-col gap-4">{reports.map((r) => <ReportCard key={r.key} report={r} range={range} filter={state.filters} />)}</div>
    </ReportPage>
  );
}
