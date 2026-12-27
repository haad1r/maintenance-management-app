import { type PointerEvent, useState } from 'react';
import type { Reading } from '@shared/contracts/meter';
import { valueText } from '@shared/meters';
import { useFormat } from '../../format';

// Drawn close to its real size on a desktop screen, so text stays readable.
const W = 760;
const H = 250;
const PLOT = { left: 70, right: 740, top: 12, bottom: 214 };

/** Round numbers that take in the lowest and highest value. */
export function scaleFor(low: number, high: number): number[] {
  const rough = (high - low || Math.abs(high) || 1) / 4;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((n) => n * unit >= rough)! * unit;
  const first = Math.floor(low / step);
  const last = Math.max(Math.ceil(high / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/** Readings over time, placed by when they were taken. The list below it has the same numbers. */
export function ReadingsChart({ name, unit, readings }: { name: string; unit: string; readings: Reading[] }) {
  const { dayOf, dateTime } = useFormat();
  const [at, setAt] = useState<number | null>(null);
  const points = [...readings].reverse().map((r) => ({ value: r.value, at: r.at, ms: new Date(r.at).getTime() }));
  if (points.length < 2) return null;
  const ticks = scaleFor(Math.min(...points.map((p) => p.value)), Math.max(...points.map((p) => p.value)));
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const [start, end] = [points[0]!.ms, points.at(-1)!.ms];
  const x = (ms: number) => PLOT.left + ((ms - start) / (end - start || 1)) * (PLOT.right - PLOT.left);
  const y = (n: number) => PLOT.bottom - ((n - low) / (high - low)) * (PLOT.bottom - PLOT.top);
  const hover = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const near = points.map((p) => Math.abs(x(p.ms) - px));
    setAt(near.indexOf(Math.min(...near)));
  };
  const point = at === null ? undefined : points[at];
  const crowded = points.length > 40;
  return (
    <figure className="relative m-0">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Readings of ${name} over time`} className="block w-full" onPointerMove={hover} onPointerLeave={() => setAt(null)}>
        {ticks.map((n) => (
          <g key={n}>
            <line x1={PLOT.left} x2={PLOT.right} y1={y(n)} y2={y(n)} stroke="var(--color-line)" />
            <text x={PLOT.left - 10} y={y(n) + 4} textAnchor="end" fontSize={12} fill="var(--color-muted)">{n.toLocaleString('en-US', { maximumFractionDigits: 3 })}</text>
          </g>
        ))}
        <text x={PLOT.left} y={PLOT.bottom + 24} fontSize={12} fill="var(--color-muted)">{dayOf(points[0]!.at)}</text>
        <text x={PLOT.right} y={PLOT.bottom + 24} textAnchor="end" fontSize={12} fill="var(--color-muted)">{dayOf(points.at(-1)!.at)}</text>
        {point && <line x1={x(point.ms)} x2={x(point.ms)} y1={PLOT.top} y2={PLOT.bottom} stroke="var(--color-faint)" />}
        <path d={points.map((p, i) => `${i ? 'L' : 'M'}${x(p.ms)},${y(p.value)}`).join('')} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinejoin="round" />
        {points.map((p, i) => (!crowded || at === i) && <circle key={i} cx={x(p.ms)} cy={y(p.value)} r={at === i ? 6 : 4.5} fill="var(--color-accent)" stroke="white" strokeWidth={2} />)}
      </svg>
      {point && (
        <div className="pointer-events-none absolute top-2 z-10 rounded border border-line bg-white px-3 py-2 text-[13px] shadow-lg" style={x(point.ms) < W / 2 ? { left: `${(x(point.ms) / W) * 100 + 2}%` } : { right: `${100 - (x(point.ms) / W) * 100 + 2}%` }}>
          <p className="font-semibold">{valueText(point.value, unit)}</p>
          <p className="text-muted">{dateTime(point.at)}</p>
        </div>
      )}
    </figure>
  );
}
