import { ChevronDown, ChevronsUpDown, ChevronUp } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import type { Figures, ReportData } from '@shared/contracts/report';
import { type Measure, measure, type ReportDef, shareOf, type Split, SPLITS } from '@shared/reports';
import { useFormat } from '../../format';
import { BarChart } from '../../ui/charts/BarChart';
import { LineChart } from '../../ui/charts/LineChart';
import { cx } from '../../ui/cx';
import { seriesOf, useFigures } from './state';

type Ratio = ReportDef['ratio'];
export const percent = (share: number | null) => (share === null ? '—' : `${share.toFixed(1)}%`);
export const NoData = () => <p className="py-8 text-center text-muted italic">No data available. Try changing the date range or the filters.</p>;

/** The totals, each over its name in its own colour, then the share they make. */
export function Totals({ measures, totals, ratio, narrow = false }: { measures: Measure[]; totals: Figures; ratio?: Ratio | undefined; narrow?: boolean }) {
  const figure = useFigures();
  const small = narrow || measures.length > 3 || measures.some((m) => measure(m).unit !== 'count');
  const size = small ? 'text-[26px] leading-8' : 'text-[38px] leading-11';
  return (
    <dl className="flex flex-wrap items-center justify-around gap-x-6 gap-y-4">
      {seriesOf(measures).map((s) => (
        <div key={s.key} className="flex flex-col-reverse items-center gap-1.5">
          <dt className="min-w-24 rounded border px-3 py-0.5 text-center font-medium" style={{ borderColor: s.colour }}>{s.label}</dt>
          <dd className={cx('font-semibold', size)}>{figure(s.key as Measure, totals[s.key as Measure])}</dd>
        </div>
      ))}
      {ratio && (
        <div className={cx('flex flex-col-reverse items-center gap-1.5', !narrow && 'border-l border-line pl-12 max-md:border-l-0 max-md:pl-0')}>
          <dt className="text-[13px] text-muted">{ratio.label}</dt>
          <dd className={cx('font-semibold', size)}>{percent(shareOf(ratio, totals))}</dd>
        </div>
      )}
    </dl>
  );
}

const STEP_NAMES = { day: 'Day', week: 'Week', month: 'Month' } as const;

export function TimeChart({ title, measures, data, wide = false }: { title: string; measures: Measure[]; data: ReportData; wide?: boolean }) {
  const { day } = useFormat();
  const figure = useFigures();
  const first = measures[0]!;
  return (
    <LineChart label={`${title}, by ${data.step}`} wide={wide} series={seriesOf(measures)} whole={measure(first).unit === 'count'} format={(n) => figure(first, n)}
      points={data.points!.map((p) => ({ key: p.start, label: day(p.start), heading: data.step === 'day' ? day(p.start) : `${STEP_NAMES[data.step]} of ${day(p.start)}`, values: p.values }))} />
  );
}

/** Where the record of a row is shown. */
const PATHS: Partial<Record<Split, string>> = { team: '/teams', user: '/users', asset: '/assets', location: '/locations', category: '/tags', vendor: '/vendors' };

export interface SortColumn {
  key: string;
  label: string;
  /** What it is sorted by. Without it, it is not. */
  value?(i: number): string | number | null;
  show(i: number): ReactNode;
}
/** Every row at once, sortable by any column. Text starts from A, numbers from the highest. */
export function SortTable({ label, columns, keys }: { label: string; columns: SortColumn[]; /** One for each row. */ keys: string[] }) {
  const [sort, setSort] = useState<{ key: string; down: boolean } | null>(null);
  const order = keys.map((_, i) => i);
  const by = columns.find((c) => c.key === sort?.key);
  if (by?.value) {
    const value = by.value;
    order.sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      // Nothing comes last either way.
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (x < y ? -1 : x > y ? 1 : 0) * (sort!.down ? -1 : 1);
    });
  }
  return (
    <div className="overflow-x-auto print:overflow-visible" tabIndex={0} role="region" aria-label={label}>
      <table className={cx('w-full text-left', columns.length > 3 && 'max-md:min-w-[640px]')}>
        <thead>
          <tr className="border-b border-line">
            {columns.map((c) => {
              const down = sort?.key === c.key ? sort.down : null;
              return (
                <th key={c.key} scope="col" aria-sort={down === null ? undefined : down ? 'descending' : 'ascending'} className="px-3 py-2.5 font-medium text-muted">
                  {!c.value ? c.label : <button type="button" className="inline-flex items-center gap-1.5 text-left" onClick={() => setSort({ key: c.key, down: down === null ? keys.some((_, i) => typeof c.value!(i) === 'number') : !down })}>
                    {c.label}{down === null ? <ChevronsUpDown size={13} className="print:hidden" aria-hidden /> : down ? <ChevronDown size={13} aria-hidden /> : <ChevronUp size={13} aria-hidden />}
                  </button>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{order.map((i) => <tr key={keys[i]} className="border-b border-line">{columns.map((c) => <td key={c.key} className="px-3 py-2.5">{c.show(i)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Every number of a report. */
export function ReportTable({ title, measures, data, by, ratio }: { title: string; measures: Measure[]; data: ReportData; by: Split; ratio?: Ratio | undefined }) {
  const { day } = useFormat();
  const figure = useFigures();
  const shown = measures.filter((m) => m in data.totals);
  const values = (i: number) => (data.points ?? data.rows!)[i]!.values;
  const row = (i: number) => data.rows![i]!;
  const name: SortColumn = data.points
    ? { key: 'name', label: STEP_NAMES[data.step], value: (i) => data.points![i]!.start, show: (i) => day(data.points![i]!.start) }
    : { key: 'name', label: SPLITS[by], value: (i) => (row(i).id === null ? null : row(i).name.toLowerCase()), show: (i) => {
      const { id, name, deleted } = row(i);
      if (id === null) return <span className="text-muted">{name}</span>;
      if (deleted) return `${name} (deleted)`;
      return PATHS[by] ? <Link to={`${PATHS[by]}/${id}`} className="text-primary hover:underline">{name}</Link> : name;
    } };
  const columns: SortColumn[] = [
    name,
    ...(by === 'team' ? [{ key: 'members', label: 'Members', value: (i: number) => row(i).members ?? null, show: (i: number) => row(i).members ?? '—' }] : []),
    ...shown.map((m) => ({ key: m, label: measure(m).label, value: (i: number) => values(i)[m] ?? null, show: (i: number) => figure(m, values(i)[m]) })),
    ...(ratio ? [{ key: 'ratio', label: ratio.label, value: (i: number) => shareOf(ratio, values(i)), show: (i: number) => percent(shareOf(ratio, values(i))) }] : []),
  ];
  const keys = data.points?.map((p) => p.start) ?? data.rows!.map((r) => r.id ?? 'none');
  return keys.length ? <SortTable label={title} columns={columns} keys={keys} /> : <NoData />;
}

/** The ten with most, in the order the server gives. */
export function SplitChart({ title, measures, data }: { title: string; measures: Measure[]; data: ReportData }) {
  const figure = useFigures();
  const rows = data.rows!.slice(0, 10);
  if (!rows.length) return <NoData />;
  return (
    <>
      <BarChart label={title} series={seriesOf(measures)} format={(n) => figure(measures[0]!, n)} rows={rows.map((r) => ({ key: r.id ?? 'none', name: r.name, values: r.values }))} />
      {data.rows!.length > 10 && <p className="pt-2 text-center text-[13px] text-muted">The first 10 of {data.rows!.length}</p>}
    </>
  );
}
