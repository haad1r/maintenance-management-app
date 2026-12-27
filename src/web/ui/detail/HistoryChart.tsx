import type { HistoryWeek } from '@shared/contracts/workorder';
import { useFormat } from '../../format';
import { LineChart } from '../charts/LineChart';

const SERIES = [
  { key: 'created', label: 'Created', colour: 'var(--color-accent)' },
  { key: 'completed', label: 'Completed', colour: 'var(--color-ok)' },
];

export function HistoryChart({ weeks }: { weeks: HistoryWeek[] }) {
  const { day } = useFormat();
  return <LineChart label="Work orders created and completed each week" series={SERIES} points={weeks.map(({ start, created, completed }) => ({ key: start, label: day(start), heading: `Week of ${day(start)}`, values: { created, completed } }))} />;
}

/** The same numbers as text. */
export function HistoryTable({ weeks }: { weeks: HistoryWeek[] }) {
  const { day } = useFormat();
  return (
    <table className="w-full text-left">
      <thead><tr className="border-b border-line text-muted">{['Week of', 'Created', 'Completed'].map((h) => <th key={h} scope="col" className="py-2 font-medium">{h}</th>)}</tr></thead>
      <tbody>{weeks.map((w) => <tr key={w.start} className="border-b border-line"><td className="py-2">{day(w.start)}</td><td>{w.created}</td><td>{w.completed}</td></tr>)}</tbody>
    </table>
  );
}
