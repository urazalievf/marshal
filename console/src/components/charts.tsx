import * as React from 'react';
import { BarChart3, Table2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { dayLabel, type DayRow, type Point } from '@/lib/insights';

// Charts drawn by hand in SVG: stacked day bars, lines, and the evening score strip. Every chart has a legend when it
// has two or more series, a hover readout, and a table view with the same numbers.

export type Series = { key: string; label: string; color: string };
export const MODEL_SERIES: Series[] = [
  { key: 'opus', label: 'Opus', color: 'var(--series-1)' }, { key: 'fable', label: 'Fable', color: 'var(--series-2)' },
  { key: 'sonnet', label: 'Sonnet', color: 'var(--series-3)' }, { key: 'haiku', label: 'Haiku', color: 'var(--series-4)' },
  { key: 'local', label: 'Local', color: 'var(--series-5)' },
];
export const modelColor = (m?: string | null) => MODEL_SERIES.find((s) => s.key === m)?.color || 'var(--muted-foreground)';

export const num = (n: number | null | undefined, digits = 1) =>
  n == null ? 'none' : Math.abs(n) >= 10_000 ? `${Math.round(n / 1000).toLocaleString('en-US')}K` : n.toLocaleString('en-US', { maximumFractionDigits: digits });

function useWidth<T extends HTMLElement>() {
  const ref = React.useRef<T>(null);
  const [w, setW] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// Round tick steps (1, 2, 5 x 10^n) up to a top that covers the data; whole numbers for counts.
function scale(max: number, integer = false) {
  const m = Math.max(max, integer ? 1 : 0.0001);
  const raw = m / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  let step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  if (integer) step = Math.max(1, Math.round(step));
  const top = Math.ceil(m / step) * step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: s.color }} />{s.label}</li>
      ))}
    </ul>
  );
}

type TableData = { columns: string[]; rows: (string | number | null)[][] };

// A chart with its title, legend and a switch to the same numbers as a table. `empty` replaces the chart with a note.
export function ChartCard({ title, sub, series, table, empty, className, children }: {
  title: string; sub?: string; series?: Series[]; table: TableData; empty?: string | null; className?: string; children: React.ReactNode;
}) {
  const [asTable, setAsTable] = React.useState(false);
  return (
    <section className={cn('rounded-lg border bg-card', className)}>
      <header className="flex flex-wrap items-start gap-x-4 gap-y-1.5 px-4 pt-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-semibold">{title}</h3>
          {sub && <p className="text-[12px] text-muted-foreground">{sub}</p>}
        </div>
        {!empty && series && series.length > 1 && !asTable && <Legend series={series} />}
        {!empty && (
          <button type="button" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} aria-label={asTable ? 'Show the chart' : 'Show as a table'}
            title={asTable ? 'Show the chart' : 'Show as a table'}
            className="-mr-1 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {asTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
          </button>
        )}
      </header>
      <div className="px-2 pt-2 pb-3">
        {empty ? <p className="px-2 py-8 text-center text-[12.5px] text-muted-foreground">{empty}</p>
          : asTable ? <DataTable {...table} /> : children}
      </div>
    </section>
  );
}

function DataTable({ columns, rows }: TableData) {
  return (
    <div className="scrollbar-thin max-h-64 overflow-auto px-2">
      <table className="w-full text-[12px] tabular-nums">
        <thead className="sticky top-0 bg-card text-muted-foreground">
          <tr>{columns.map((c, i) => <th key={c} className={cn('py-1 font-medium', i ? 'text-right' : 'text-left')}>{c}</th>)}</tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r, j) => <tr key={j}>{r.map((v, i) => <td key={i} className={cn('py-1', i ? 'text-right' : 'text-left')}>{v ?? 'none'}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

// The days shown under the axis: about six, always the last.
const labelled = (n: number, i: number) => i === n - 1 || (i % Math.max(1, Math.ceil(n / 6)) === 0 && n - 1 - i >= Math.ceil(n / 12));

const M = { l: 42, r: 10, t: 8, b: 22 };

// A day under the axis: the first one starts at its point, the last one ends there, so neither is cut off.
function DayTick({ x, i, n, h, day }: { x: number; i: number; n: number; h: number; day: string }) {
  const anchor = i === 0 && n > 12 ? 'start' : i === n - 1 && n > 12 ? 'end' : 'middle';
  return <text x={anchor === 'start' ? x - 4 : anchor === 'end' ? x + 4 : x} y={h - 6} textAnchor={anchor} className="fill-muted-foreground text-[10.5px]">{dayLabel(day)}</text>;
}

function Readout({ x, w, children }: { x: number; w: number; children: React.ReactNode }) {
  const left = Math.min(Math.max(x - 80, 0), Math.max(0, w - 168));
  return (
    <div className="pointer-events-none absolute top-1 z-10 w-[168px] rounded-md border bg-popover px-2.5 py-1.5 text-[11.5px] shadow-sm" style={{ left }}>
      {children}
    </div>
  );
}

function ReadoutRows({ title, lines }: { title: string; lines: { color?: string; label: string; value: string }[] }) {
  return (
    <>
      <div className="mb-0.5 font-medium">{title}</div>
      {lines.map((l) => (
        <div key={l.label} className="flex items-center gap-1.5 text-muted-foreground">
          {l.color && <span className="size-2 rounded-[2px]" style={{ background: l.color }} />}
          <span className="flex-1">{l.label}</span><span className="tabular-nums text-foreground">{l.value}</span>
        </div>
      ))}
    </>
  );
}

// One style per axis: whole numbers, compact (10K) once the axis reaches 10,000, with a prefix such as $.
const tick = (t: number, top: number, prefix: string) =>
  `${prefix}${top >= 10_000 ? `${(t / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K` : t.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

function Axes({ w, h, ticks, top, bottom = 0, prefix = '' }: { w: number; h: number; ticks: number[]; top: number; bottom?: number; prefix?: string }) {
  const y = (v: number) => M.t + (h - M.t - M.b) * (1 - (v - bottom) / (top - bottom));
  return (
    <g>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={M.l} x2={w - M.r} y1={y(t)} y2={y(t)} stroke={t === bottom ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} shapeRendering="crispEdges" />
          <text x={M.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10.5px] tabular-nums">{tick(t, top, prefix)}</text>
        </g>
      ))}
    </g>
  );
}

// Bars stacked by series, one per day, 2px of card between the parts, the top part rounded.
export function StackedBars({ rows, series, height = 176, unit = '', fmt = (n: number) => num(n), prefix = '' }: {
  rows: DayRow[]; series: Series[]; height?: number; unit?: string; fmt?: (n: number) => string; prefix?: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = React.useState<number | null>(null);
  const totals = rows.map((r) => series.reduce((a, s) => a + (Number(r[s.key]) || 0), 0));
  const { top, ticks } = scale(Math.max(0, ...totals), true);
  const plotW = Math.max(0, w - M.l - M.r);
  const plotH = height - M.t - M.b;
  const band = rows.length ? plotW / rows.length : 0;
  const barW = Math.max(2, Math.min(24, band * 0.68));
  const y = (v: number) => M.t + plotH * (1 - v / top);
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label={`${series.map((s) => s.label).join(', ')} per day`}>
          <Axes w={w} h={height} ticks={ticks} top={top} prefix={prefix} />
          {rows.map((r, i) => {
            const cx = M.l + band * i + band / 2;
            let acc = 0;
            const parts = series.map((s) => ({ s, v: Number(r[s.key]) || 0 })).filter((p) => p.v > 0);
            return (
              <g key={r.day}>
                {hover === i && <rect x={cx - band / 2} y={M.t} width={band} height={plotH} className="fill-accent" opacity={0.6} />}
                {parts.map((p, j) => {
                  const y0 = y(acc);
                  acc += p.v;
                  const y1 = y(acc);
                  const gap = j > 0 ? 2 : 0;
                  const hgt = Math.max(0, y0 - y1 - gap);
                  const x0 = cx - barW / 2;
                  const last = j === parts.length - 1;
                  const rr = last ? Math.min(4, hgt, barW / 2) : 0;
                  const yb = y0 - gap;
                  const d = `M${x0},${yb} V${y1 + rr} Q${x0},${y1} ${x0 + rr},${y1} H${x0 + barW - rr} Q${x0 + barW},${y1} ${x0 + barW},${y1 + rr} V${yb} Z`;
                  return <path key={p.s.key} d={d} fill={p.s.color} />;
                })}
                {labelled(rows.length, i) && <DayTick x={cx} i={i} n={rows.length} h={height} day={r.day} />}
                <rect x={cx - band / 2} y={M.t} width={band} height={plotH} fill="transparent" tabIndex={0}
                  aria-label={`${dayLabel(r.day)}: ${totals[i]} ${unit}`.trim()} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  className="outline-none" />
              </g>
            );
          })}
        </svg>
      )}
      {hover != null && rows[hover] && (
        <Readout x={M.l + band * hover + band / 2} w={w}>
          <ReadoutRows title={`${dayLabel(rows[hover].day)}: ${fmt(totals[hover])}${unit ? ` ${unit}` : ''}`}
            lines={series.filter((s) => Number(rows[hover][s.key]) > 0).map((s) => ({ color: s.color, label: s.label, value: fmt(Number(rows[hover][s.key])) }))} />
        </Readout>
      )}
    </div>
  );
}

// Lines on one scale, a gap where a day has no number, a dot at each line's last point, a crosshair on hover.
// `refLine` is a dashed limit (named, with its number) drawn across the plot.
export function Lines({ rows, series, height = 176, yMin: fixedMin, yMax, integer = false, fit = false, refLine, fmt = (n: number) => num(n), prefix = '' }: {
  rows: DayRow[]; series: Series[]; height?: number; yMin?: number; yMax?: number; integer?: boolean; fit?: boolean;
  refLine?: { value: number; label: string }; fmt?: (n: number) => string; prefix?: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = React.useState<number | null>(null);
  const values = rows.flatMap((r) => series.map((s) => r[s.key])).filter((v): v is number => typeof v === 'number');
  // `fit`: the axis spans the data (a balance that moves a little near a large number), not zero to the top.
  const lo = values.length ? Math.min(...values) : 0;
  const hi = Math.max(0, ...values, refLine?.value ?? 0);
  const step = fit && values.length ? scale(Math.max(hi - lo, Math.abs(hi) * 0.02, 1)).ticks[1] || 1 : 0;
  const yMin = fixedMin ?? (step ? Math.floor((lo - (hi - lo) * 0.1) / step) * step : 0);
  const fitTop = step ? Math.ceil((hi + (hi - lo) * 0.1) / step) * step : 0;
  const { top, ticks } = yMax != null ? { top: yMax, ticks: scale(yMax, integer).ticks.filter((t) => t <= yMax && t >= yMin) }
    : step ? { top: fitTop, ticks: Array.from({ length: Math.round((fitTop - yMin) / step) + 1 }, (_, i) => yMin + i * step) }
    : scale(hi * 1.05, integer);
  const plotW = Math.max(0, w - M.l - M.r);
  const plotH = height - M.t - M.b;
  const band = rows.length ? plotW / rows.length : 0;
  const x = (i: number) => M.l + band * i + band / 2;
  const y = (v: number) => M.t + plotH * (1 - (v - yMin) / (top - yMin));
  const segments = (key: string) => {
    const out: string[] = [];
    let cur = '';
    rows.forEach((r, i) => {
      const v = r[key];
      if (typeof v === 'number') cur += `${cur ? 'L' : 'M'}${x(i)},${y(v)}`;
      else if (cur) { out.push(cur); cur = ''; }
    });
    if (cur) out.push(cur);
    return out;
  };
  const lone = (key: string) => rows.map((r, i) => ({ i, v: r[key] })).filter(({ i, v }) => typeof v === 'number'
    && typeof rows[i - 1]?.[key] !== 'number' && typeof rows[i + 1]?.[key] !== 'number');
  const lastOf = (key: string) => { for (let i = rows.length - 1; i >= 0; i -= 1) if (typeof rows[i][key] === 'number') return i; return -1; };
  const pick = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - box.left - M.l) / band);
    setHover(i >= 0 && i < rows.length ? i : null);
  };
  const dot = (cx: number, cy: number, color: string, k: string) => <circle key={k} cx={cx} cy={cy} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />;
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {w > 0 && (
        <svg width={w} height={height} onMouseMove={pick} role="img" aria-label={`${series.map((s) => s.label).join(', ')} by day`}>
          <Axes w={w} h={height} ticks={ticks} top={top} bottom={yMin} prefix={prefix} />
          {refLine && (
            <g>
              <line x1={M.l} x2={w - M.r} y1={y(refLine.value)} y2={y(refLine.value)} stroke="var(--muted-foreground)" strokeWidth={1.5} strokeDasharray="6 4" />
              <text x={w - M.r} y={y(refLine.value) - 5} textAnchor="end" className="fill-muted-foreground text-[10.5px]">{refLine.label} {fmt(refLine.value)}</text>
            </g>
          )}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={M.t} y2={M.t + plotH} stroke="var(--axis)" strokeWidth={1} />}
          {series.map((s) => (
            <g key={s.key}>
              {segments(s.key).map((d, j) => <path key={j} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
              {lone(s.key).map(({ i, v }) => dot(x(i), y(v as number), s.color, `lone${i}`))}
              {lastOf(s.key) >= 0 && dot(x(lastOf(s.key)), y(rows[lastOf(s.key)][s.key] as number), s.color, 'end')}
              {hover != null && typeof rows[hover]?.[s.key] === 'number' && dot(x(hover), y(rows[hover][s.key] as number), s.color, 'hover')}
            </g>
          ))}
          {rows.map((r, i) => labelled(rows.length, i) && <DayTick key={r.day} x={x(i)} i={i} n={rows.length} h={height} day={r.day} />)}
        </svg>
      )}
      {hover != null && rows[hover] && (
        <Readout x={x(hover)} w={w}>
          <ReadoutRows title={dayLabel(rows[hover].day)} lines={[
            ...series.map((s) => ({ color: s.color, label: s.label, value: typeof rows[hover][s.key] === 'number' ? fmt(rows[hover][s.key] as number) : 'none' })),
            ...(refLine ? [{ label: refLine.label, value: fmt(refLine.value) }] : []),
          ]} />
        </Readout>
      )}
    </div>
  );
}

export const pointsAsRows = (points: Point[], key = 'value'): DayRow[] => points.map((p) => ({ day: p.day, [key]: p.value }) as DayRow);

// One row per habit, one square per day: filled for done, pale for not done, empty where nothing was logged.
export function ScoreStrip({ rows, habits }: { rows: DayRow[]; habits: { k: string; label: string; tip: string }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const labelW = 22;
  const cell = rows.length ? Math.max(6, Math.min(22, Math.floor((w - labelW) / rows.length) - 2)) : 0;
  return (
    <div ref={ref} className="px-2">
      {w > 0 && habits.map((h) => (
        <div key={h.k} className="flex items-center" style={{ height: cell + 4 }}>
          <span className="shrink-0 text-[11px] font-medium text-muted-foreground" style={{ width: labelW }} title={h.tip}>{h.label}</span>
          <div className="flex gap-[2px]">
            {rows.map((r) => {
              const v = r[h.k];
              return (
                <span key={r.day} title={`${dayLabel(r.day)}: ${h.tip}, ${v === 1 ? 'yes' : v === 0 ? 'no' : 'not logged'}`}
                  className={cn('rounded-[3px]', v == null && 'border border-dashed border-[var(--grid)]')}
                  style={{ width: cell, height: cell, background: v === 1 ? 'var(--series-1)' : v === 0 ? 'var(--grid)' : undefined }} />
              );
            })}
          </div>
        </div>
      ))}
      {w > 0 && rows.length > 0 && (
        <div className="mt-1 flex justify-between text-[10.5px] text-muted-foreground" style={{ marginLeft: labelW, width: rows.length * (cell + 2) }}>
          <span>{dayLabel(rows[0].day)}</span><span>{dayLabel(rows[rows.length - 1].day)}</span>
        </div>
      )}
    </div>
  );
}

// Eight small bars, a project's merges per week; the title of each says which week.
export function WeekBars({ values, now = new Date() }: { values: number[]; now?: Date }) {
  const max = Math.max(1, ...values);
  return (
    <span className="inline-flex h-6 items-end gap-[2px]" role="img" aria-label={`Merged per week, oldest first: ${values.join(', ')}`}>
      {values.map((v, i) => {
        const end = new Date(now.getTime() - (values.length - 1 - i) * 7 * 86_400_000);
        return <span key={i} title={`Week to ${end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}: ${v} merged`}
          className="w-[6px] rounded-t-[2px]" style={{ height: v ? `${Math.max(3, (v / max) * 24)}px` : '1px', background: v ? 'var(--series-1)' : 'var(--axis)' }} />;
      })}
    </span>
  );
}
