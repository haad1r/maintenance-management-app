import type { Series } from './LineChart';
import { Legend } from './LineChart';

/** One group of bars for each row, longest scale shared by all. Every bar carries its number. */
export function BarChart({ label, rows, series, format = (n) => n.toLocaleString('en-US') }: {
  label: string; rows: { key: string; name: string; values: Record<string, number | null | undefined> }[]; series: Series[]; format?(n: number): string;
}) {
  const top = Math.max(0, ...rows.flatMap((r) => series.map((s) => r.values[s.key] ?? 0))) || 1;
  return (
    <figure className="m-0 flex flex-col gap-3">
      <ul aria-label={label} className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(90px,28%)_1fr] items-center gap-3 max-md:gap-2">
            <span className="truncate text-right" title={r.name}>{r.name}</span>
            <span className="flex flex-col gap-0.5">
              {series.map((s) => {
                const value = r.values[s.key];
                return (
                  <span key={s.key} title={`${s.label}: ${value === null || value === undefined ? 'nothing' : format(value)}`} className="flex items-center gap-2 text-[13px]">
                    <span className="h-3.5 rounded-r" style={{ width: `${((value ?? 0) / top) * 80}%`, minWidth: value ? 3 : 1, background: s.colour }} />
                    <span className="sr-only">{s.label}</span>
                    {value === null || value === undefined ? '—' : format(value)}
                  </span>
                );
              })}
            </span>
          </li>
        ))}
      </ul>
      {series.length > 1 && <Legend series={series} />}
    </figure>
  );
}
