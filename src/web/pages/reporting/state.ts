import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { type Figures, type ReportData, reportRange } from '@shared/contracts/report';
import { type Cell, toCsv } from '@shared/csv';
import type { Filter } from '@shared/filters';
import { type Measure, measure, type Range, rangeText, resolveRange, type Split, SPLITS, tonesOf, USUAL_RANGE } from '@shared/reports';
import { api, messageOf } from '../../api';
import { useFormat, useMoney } from '../../format';
import type { Series } from '../../ui/charts/LineChart';
import { useListParams } from '../../ui/listpage/state';

const TONES = { blue: 'var(--color-accent)', green: 'var(--color-ok)', orange: 'var(--color-warn)', red: 'var(--color-danger)', purple: 'var(--color-c-purple)', grey: 'var(--color-c-grey)' };

export const seriesOf = (measures: Measure[]): Series[] => tonesOf(measures).map((tone, i) => ({ key: measures[i]!, label: measure(measures[i]!).label, colour: TONES[tone] }));

export function readRange(text: string | null): Range | null {
  const [from, to] = (text ?? '').split('~');
  const parsed = reportRange.safeParse(to ? { from, to } : { preset: from });
  return parsed.success ? parsed.data : null;
}

/** The chosen days live in the address, like the filters. */
export function useRange(usual: Range = USUAL_RANGE) {
  const [params, change] = useListParams();
  const { today } = useFormat();
  const given = readRange(params.get('range'));
  const range = given ?? usual;
  return { range, dates: resolveRange(range, today()), chosen: given, setRange: (r: Range | null) => change((p) => (r ? p.set('range', rangeText(r)) : p.delete('range'))) };
}

export interface Ask {
  measures: Measure[];
  by: Split;
  range: Range;
  filter: Filter[];
}
const searchOf = ({ measures, by, range, filter }: Ask) => String(new URLSearchParams({ measures: measures.join(), by, range: JSON.stringify(range), filter: JSON.stringify(filter) }));
const asking = (ask: Ask) => ({ queryKey: ['reports', 'figures', searchOf(ask)], queryFn: () => api<ReportData>(`/reports?${searchOf(ask)}`) });
export const useReport = (ask: Ask) =>
  useQuery({ ...asking(ask), placeholderData: keepPreviousData, enabled: ask.measures.length > 0 });

/** Writes a figure in its own unit. */
export function useFigures() {
  const money = useMoney();
  return (m: Measure, value: number | null | undefined): string => {
    if (value === null || value === undefined) return '—';
    const { unit } = measure(m);
    if (unit === 'money') return money(value);
    if (unit === 'hours') return `${value.toLocaleString('en-US', { maximumFractionDigits: 1 })} h`;
    return value.toLocaleString('en-US');
  };
}

const plain = (m: Measure, value: number | null | undefined): Cell => {
  if (value === null || value === undefined) return null;
  return measure(m).unit === 'money' ? value / 100 : Math.round(value * 100) / 100;
};
const heading = (m: Measure) => `${measure(m).label}${measure(m).unit === 'hours' ? ' (hours)' : ''}`;

/** A report as rows for a spreadsheet: one for each day, week, month or record, and the total. */
export function reportRows(title: string, first: string, measures: Measure[], data: ReportData): Cell[][] {
  const line = (name: string, values: Figures): Cell[] => [name, ...measures.map((m) => plain(m, values[m]))];
  return [
    [title],
    [first, ...measures.map(heading)],
    ...(data.points?.map((p) => line(p.start, p.values)) ?? data.rows!.map((r) => line(r.name, r.values))),
    line('Total', data.totals),
  ];
}

export function download(name: string, rows: Cell[][]) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  link.download = `${name}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Every report of a page in one spreadsheet, once all of them are there. */
export function useExportAll(name: string, reports: (Ask & { title: string })[]) {
  const answers = useQueries({ queries: reports.map(asking) });
  return {
    disabled: answers.some((a) => a.isPending),
    onCsv: () =>
      download(name, reports.flatMap((r, i) => {
        const { data, error } = answers[i]!;
        return [...(data ? reportRows(r.title, r.by === 'time' ? 'From' : SPLITS[r.by], r.measures, data) : [[r.title], [`This report could not be shown: ${messageOf(error)}`]]), []];
      })),
  };
}
