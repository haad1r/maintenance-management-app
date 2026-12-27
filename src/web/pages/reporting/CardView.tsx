import type { NewCard } from '@shared/contracts/dashboard';
import { type Range, RANGE_PRESETS, rangeText } from '@shared/reports';
import { useFormat } from '../../format';
import { ErrorState, Skeleton } from '../../ui/display';
import { Ignored } from './common';
import { ReportTable, SplitChart, TimeChart, Totals } from './ReportView';
import { useReport } from './state';

export function useRangeName() {
  const { day } = useFormat();
  return (r: Range) => ('preset' in r ? RANGE_PRESETS[r.preset] : `${day(r.from)} - ${day(r.to)}`);
}

/** The address of the builder with this report in it. */
export function cardSearch({ title, measures, by, show, range, filter }: NewCard): string {
  return String(new URLSearchParams({ title, measures: measures.join(), by, show, range: rangeText(range), ...(filter.length ? { filter: JSON.stringify(filter) } : {}) }));
}

/** A report in the look that was chosen for it. */
export function CardView({ card, range = card.range }: { card: NewCard; range?: Range }) {
  const { title, measures, by, show, filter } = card;
  const { data: latest, isPlaceholderData, error, refetch } = useReport({ measures, by, range, filter });
  // What another choice gave must not stand under these names.
  const data = isPlaceholderData && (!latest || !measures.every((m) => m in latest.totals) || (by === 'time') !== !!latest.points) ? undefined : latest;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return <Skeleton rows={3} />;
  return (
    <>
      {show === 'number' && <Totals narrow measures={measures} totals={data.totals} />}
      {show === 'line' && <TimeChart title={title} measures={measures} data={data} />}
      {show === 'bar' && <SplitChart title={title} measures={measures} data={data} />}
      {show === 'table' && <div className="max-h-96 overflow-y-auto print:max-h-none"><ReportTable key={`${measures.join()} ${by}`} title={title} measures={measures} data={data} by={by} /></div>}
      <Ignored fields={data.ignored} />
    </>
  );
}
