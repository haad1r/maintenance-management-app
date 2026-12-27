import { usePhone } from '../usePhone';
import { type PointerEvent, useState } from 'react';

// Drawn close to its real size on a desktop screen, so text stays readable.
const H = 320;
const STEPS = 10;

export interface Series {
  key: string;
  label: string;
  colour: string;
}
export interface Point {
  key: string;
  /** Under the chart, and in full above the values. */
  label: string;
  heading: string;
  /** Null leaves a gap. */
  values: Record<string, number | null | undefined>;
}

/** The smallest round number the data fits under. Counts never go below ten, so that a step is a whole number. */
export function ceiling(most: number, whole: boolean): number {
  const start = whole || most <= 0 ? 10 : 10 ** Math.floor(Math.log10(most));
  for (let unit = start; ; unit *= 10) for (const n of [1, 2, 5]) if (unit * n >= most) return unit * n;
}

export const Legend = ({ series }: { series: Series[] }) => (
  <figcaption className="flex flex-wrap justify-center gap-x-5 gap-y-1 pt-1 text-[13px]">
    {series.map((s) => <span key={s.key} className="inline-flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: s.colour }} />{s.label}</span>)}
  </figcaption>
);

export function LineChart({ label, points, series, whole = true, format = (n) => n.toLocaleString('en-US'), wide = false, legend = true, top: fixedTop }: {
  label: string; points: Point[]; series: Series[]; /** Counts, which have no fractions. */ whole?: boolean; format?(n: number): string; wide?: boolean; legend?: boolean; /** Where the scale ends, when that is known. */ top?: number;
}) {
  const [at, setAt] = useState<number | null>(null);
  const phone = usePhone();
  const W = phone ? 400 : wide ? 1160 : 760;
  const top = fixedTop ?? ceiling(Math.max(0, ...points.flatMap((p) => series.map((s) => p.values[s.key] ?? 0))), whole);
  const ticks = Array.from({ length: STEPS + 1 }, (_, i) => (top / STEPS) * i);
  const plot = { left: Math.max(48, String(format(top)).length * 7 + 22), right: W - (phone ? 16 : 32), top: 10, bottom: 234 };
  const x = (i: number) => (points.length === 1 ? (plot.left + plot.right) / 2 : plot.left + (i * (plot.right - plot.left)) / (points.length - 1));
  const y = (n: number) => plot.bottom - (n / top) * (plot.bottom - plot.top);
  // Level at every point, so a curve never dips below zero or above the point's own number.
  const line = (key: string) =>
    points.map((p, i) => {
      const value = p.values[key];
      if (value === null || value === undefined) return '';
      const before = i ? points[i - 1]!.values[key] : null;
      if (before === null || before === undefined) return `M${x(i)},${y(value)}`;
      const middle = (x(i - 1) + x(i)) / 2;
      return `C${middle},${y(before)} ${middle},${y(value)} ${x(i)},${y(value)}`;
    }).join('');
  const everyNth = Math.ceil(points.length / (phone ? 5 : wide ? 20 : 12));
  const crowded = points.length > 60;
  const hover = (e: PointerEvent<SVGSVGElement>) => {
    const frame = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - frame.left) / frame.width) * W;
    const near = points.map((_, i) => Math.abs(x(i) - px));
    setAt(near.indexOf(Math.min(...near)));
  };
  const point = at === null ? undefined : points[at];
  return (
    <figure className="relative m-0">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="block w-full" onPointerMove={hover} onPointerLeave={() => setAt(null)}>
        {ticks.map((n, i) => (
          <g key={n}>
            <line x1={plot.left - (i % 2 ? 0 : 10)} x2={plot.right} y1={y(n)} y2={y(n)} stroke="var(--color-line)" />
            {i % 2 === 0 && <text x={plot.left - 15} y={y(n) + 4} textAnchor="end" fontSize={11} fill="var(--color-muted)">{format(n)}</text>}
          </g>
        ))}
        {points.map((p, i) => i % everyNth === 0 && (
          <g key={p.key}>
            <line x1={x(i)} x2={x(i)} y1={plot.top} y2={plot.bottom} stroke="var(--color-line)" />
            <text transform={`translate(${x(i) - 2},${plot.bottom + 14}) rotate(60)`} fontSize={11} fill="var(--color-muted)">{p.label}</text>
          </g>
        ))}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={plot.top} y2={plot.bottom} stroke="var(--color-faint)" />}
        {[...series].reverse().map((s) => (
          <g key={s.key}>
            <path d={line(s.key)} fill="none" stroke={s.colour} strokeWidth={2} />
            {points.map((p, i) => {
              const value = p.values[s.key];
              return value !== null && value !== undefined && (!crowded || at === i) && <circle key={p.key} cx={x(i)} cy={y(value)} r={at === i ? 6 : 5} fill={s.colour} stroke="white" strokeWidth={2} />;
            })}
          </g>
        ))}
      </svg>
      {point && at !== null && (
        <div className="pointer-events-none absolute top-2 z-10 rounded border border-line bg-white px-3 py-2 text-[13px] shadow-lg" style={at < points.length / 2 ? { left: `${(x(at) / W) * 100 + 2}%` } : { right: `${100 - (x(at) / W) * 100 + 2}%` }}>
          <p className="pb-1 font-semibold">{point.heading}</p>
          {series.map((s) => {
            const value = point.values[s.key];
            return <p key={s.key} className="flex items-center gap-2"><span className="h-0.5 w-3" style={{ background: s.colour }} /><span className="font-semibold">{value === null || value === undefined ? '—' : format(value)}</span> {s.label}</p>;
          })}
        </div>
      )}
      {legend && <Legend series={series} />}
    </figure>
  );
}
