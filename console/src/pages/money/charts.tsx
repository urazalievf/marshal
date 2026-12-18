import * as React from 'react';
import { cn } from '@/lib/utils';
import { usd } from './shared';

// The Money page's own charts: how this month's spending runs against last month's, a balance over time, a tiny
// sparkline per account and a year of money in against money out. One accent color; last month and budgets in grey.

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

const niceTop = (max: number) => {
  const m = Math.max(max, 1);
  const p = 10 ** Math.floor(Math.log10(m / 4));
  const f = m / 4 / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  return { top: Math.ceil(m / step) * step, step };
};
const short = (n: number) => (Math.abs(n) >= 1000 ? `$${Math.round(n / 100) / 10}K`.replace('.0K', 'K') : `$${Math.round(n)}`);

function Readout({ x, w, children }: { x: number; w: number; children: React.ReactNode }) {
  const left = Math.min(Math.max(x - 90, 0), Math.max(0, w - 180));
  return (
    <div className="pointer-events-none absolute top-0 z-10 w-[180px] rounded-lg border bg-popover px-3 py-2 text-[12px] shadow-pop" style={{ left }}>
      {children}
    </div>
  );
}

// Cumulative spending by day of the month: this month (filled, up to today), last month (dashed) and the budget.
export function PaceChart({ pace, budget, month, height = 220 }: {
  pace: { day: number; thisMonth: number | null; lastMonth: number | null }[]; budget: number | null; month: string; height?: number;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = React.useState<number | null>(null);
  const M = { l: 44, r: 12, t: 12, b: 24 };
  const days = pace.length || 30;
  const max = Math.max(1, budget ?? 0, ...pace.map((p) => Math.max(p.thisMonth ?? 0, p.lastMonth ?? 0)));
  const { top, step } = niceTop(max * 1.08);
  const pw = Math.max(0, w - M.l - M.r);
  const ph = height - M.t - M.b;
  const x = (d: number) => M.l + (pw * (d - 1)) / Math.max(1, days - 1);
  const y = (v: number) => M.t + ph * (1 - v / top);
  const line = (key: 'thisMonth' | 'lastMonth') => pace.filter((p) => typeof p[key] === 'number').map((p, i) => `${i ? 'L' : 'M'}${x(p.day)},${y(p[key] as number)}`).join('');
  const now = pace.filter((p) => typeof p.thisMonth === 'number');
  const last = now.at(-1);
  const area = now.length ? `${line('thisMonth')}L${x(last!.day)},${y(0)}L${x(now[0].day)},${y(0)}Z` : '';
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const [yy, mm] = month.split('-').map(Number);
  const label = (d: number) => new Date(Date.UTC(yy, mm - 1, d)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const pick = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const d = Math.round(((e.clientX - box.left - M.l) / Math.max(1, pw)) * (days - 1)) + 1;
    setHover(d >= 1 && d <= days ? d : null);
  };
  const h = hover ? pace.find((p) => p.day === hover) : null;
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {w > 0 && (
        <svg width={w} height={height} onMouseMove={pick} role="img" aria-label="Spending this month against last month, by day">
          <defs>
            <linearGradient id="pace-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.l} x2={w - M.r} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
              <text x={M.l - 8} y={y(t) + 3.5} textAnchor="end" className="amount fill-muted-foreground text-[10.5px] tabular-nums">{short(t)}</text>
            </g>
          ))}
          {[1, 8, 15, 22, days].map((d) => (
            <text key={d} x={x(d)} y={height - 6} textAnchor={d === 1 ? 'start' : d === days ? 'end' : 'middle'} className="fill-muted-foreground text-[10.5px]">{label(d)}</text>
          ))}
          {budget ? (
            <g>
              <line x1={M.l} x2={w - M.r} y1={y(budget)} y2={y(budget)} stroke="var(--muted-foreground)" strokeOpacity={0.55} strokeWidth={1.25} strokeDasharray="2 4" />
              <text x={w - M.r} y={y(budget) - 6} textAnchor="end" className="amount fill-muted-foreground text-[10.5px]">Budget {short(budget)}</text>
            </g>
          ) : null}
          <path d={line('lastMonth')} fill="none" stroke="var(--muted-foreground)" strokeOpacity={0.6} strokeWidth={1.75} strokeDasharray="5 4" strokeLinecap="round" />
          {area && <path d={area} fill="url(#pace-fill)" />}
          <path d={line('thisMonth')} fill="none" stroke="var(--primary)" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
          {last && <circle cx={x(last.day)} cy={y(last.thisMonth as number)} r={4.5} fill="var(--primary)" stroke="var(--card)" strokeWidth={2} />}
          {hover && <line x1={x(hover)} x2={x(hover)} y1={M.t} y2={M.t + ph} stroke="var(--axis)" strokeWidth={1} />}
        </svg>
      )}
      {h && (
        <Readout x={x(h.day)} w={w}>
          <div className="mb-1 font-medium">{label(h.day)}</div>
          <div className="flex justify-between gap-3"><span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-primary" />This month</span>
            <span className="amount tabular-nums">{h.thisMonth == null ? 'not yet' : usd(h.thisMonth)}</span></div>
          <div className="flex justify-between gap-3 text-muted-foreground"><span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-muted-foreground/60" />Last month</span>
            <span className="amount tabular-nums">{h.lastMonth == null ? 'none' : usd(h.lastMonth)}</span></div>
        </Readout>
      )}
    </div>
  );
}

// A balance over time, filled underneath; the axis spans the data so small moves on a large balance still show.
export function AreaTrend({ points, height = 180, id = 'trend', color = 'var(--primary)' }: {
  points: { day: string; value: number }[]; height?: number; id?: string; color?: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = React.useState<number | null>(null);
  const M = { l: 52, r: 12, t: 10, b: 22 };
  const vs = points.map((p) => p.value);
  const lo = vs.length ? Math.min(...vs) : 0;
  const hi = vs.length ? Math.max(...vs) : 1;
  // Round gridlines (130K, 140K, 150K), with a little room above and below the line.
  const span = Math.max(hi - lo, Math.abs(hi) * 0.02, 1);
  const raw = span / 3;
  const p10 = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((f) => raw <= f * p10)! * p10;
  const min = Math.floor((lo - span * 0.06) / step) * step;
  const max = Math.ceil((hi + span * 0.06) / step) * step;
  const pw = Math.max(0, w - M.l - M.r);
  const ph = height - M.t - M.b;
  const x = (i: number) => M.l + (pw * i) / Math.max(1, points.length - 1);
  const y = (v: number) => M.t + ph * (1 - (v - min) / (max - min));
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join('');
  const area = points.length > 1 ? `${d}L${x(points.length - 1)},${M.t + ph}L${x(0)},${M.t + ph}Z` : '';
  const ticks: number[] = [];
  for (let t = min + step; t < max + step / 2; t += step) ticks.push(t);
  const fmtDay = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const pick = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left - M.l) / Math.max(1, pw)) * (points.length - 1));
    setHover(i >= 0 && i < points.length ? i : null);
  };
  if (points.length < 2) return <div className="grid h-[120px] place-items-center text-[12px] text-muted-foreground">Fills in from the next sync, one point a day.</div>;
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {w > 0 && (
        <svg width={w} height={height} onMouseMove={pick} role="img" aria-label="Balance over time">
          <defs>
            <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.2" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t, i) => (
            <g key={i}>
              <line x1={M.l} x2={w - M.r} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
              <text x={M.l - 8} y={y(t) + 3.5} textAnchor="end" className="amount fill-muted-foreground text-[10.5px] tabular-nums">{short(t)}</text>
            </g>
          ))}
          {[0, Math.floor((points.length - 1) / 2), points.length - 1].map((i, n) => (
            <text key={n} x={x(i)} y={height - 5} textAnchor={n === 0 ? 'start' : n === 2 ? 'end' : 'middle'} className="fill-muted-foreground text-[10.5px]">{fmtDay(points[i].day)}</text>
          ))}
          <path d={area} fill={`url(#${id}-fill)`} />
          <path d={d} fill="none" stroke={color} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(points.length - 1)} cy={y(points.at(-1)!.value)} r={4.5} fill={color} stroke="var(--card)" strokeWidth={2} />
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={M.t} y2={M.t + ph} stroke="var(--axis)" strokeWidth={1} />}
          {hover != null && <circle cx={x(hover)} cy={y(points[hover].value)} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />}
        </svg>
      )}
      {hover != null && points[hover] && (
        <Readout x={x(hover)} w={w}>
          <div className="flex justify-between gap-3"><span>{fmtDay(points[hover].day)}</span><span className="amount font-medium tabular-nums">{usd(points[hover].value)}</span></div>
        </Readout>
      )}
    </div>
  );
}

// An account's last 90 days in a line the size of a word; green going up, grey otherwise (the number says how much).
export function Spark({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return <span className={cn('inline-block h-6 w-[84px]', className)} />;
  const w = 84;
  const h = 24;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(w * i) / (values.length - 1)},${2 + (h - 4) * (1 - (v - lo) / span)}`).join('');
  const up = values.at(-1)! >= values[0];
  return (
    <svg width={w} height={h} className={cn('shrink-0', className)} aria-hidden="true">
      <path d={d} fill="none" stroke={up ? 'var(--ok)' : 'var(--muted-foreground)'} strokeOpacity={up ? 0.9 : 0.6} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// Money in and money out per month, side by side, with what was kept above each pair.
export function CashflowBars({ rows, height = 240 }: { rows: { month: string; label: string; income: number; spent: number; net: number }[]; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = React.useState<number | null>(null);
  const M = { l: 48, r: 8, t: 22, b: 24 };
  const { top, step } = niceTop(Math.max(1, ...rows.flatMap((r) => [r.income, r.spent])) * 1.05);
  const pw = Math.max(0, w - M.l - M.r);
  const ph = height - M.t - M.b;
  const band = rows.length ? pw / rows.length : 0;
  const bar = Math.min(18, band * 0.3);
  const y = (v: number) => M.t + ph * (1 - v / top);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label="Money in and money out by month">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.l} x2={w - M.r} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
              <text x={M.l - 8} y={y(t) + 3.5} textAnchor="end" className="amount fill-muted-foreground text-[10.5px] tabular-nums">{short(t)}</text>
            </g>
          ))}
          {rows.map((r, i) => {
            const cx = M.l + band * i + band / 2;
            return (
              <g key={r.month} onMouseEnter={() => setHover(i)}>
                <rect x={M.l + band * i} y={M.t} width={band} height={ph} fill={hover === i ? 'var(--accent)' : 'transparent'} rx={6} />
                <rect x={cx - bar - 1.5} y={y(r.income)} width={bar} height={Math.max(0, y(0) - y(r.income))} rx={3} fill="var(--ok)" fillOpacity={0.85} />
                <rect x={cx + 1.5} y={y(r.spent)} width={bar} height={Math.max(0, y(0) - y(r.spent))} rx={3} fill="var(--primary)" fillOpacity={0.85} />
                <text x={cx} y={height - 6} textAnchor="middle" className="fill-muted-foreground text-[10.5px]">{r.label}</text>
              </g>
            );
          })}
        </svg>
      )}
      {hover != null && rows[hover] && (
        <Readout x={M.l + band * hover + band / 2} w={w}>
          <div className="mb-1 font-medium">{rows[hover].label}</div>
          <div className="flex justify-between"><span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-ok" />In</span><span className="amount tabular-nums">{usd(rows[hover].income)}</span></div>
          <div className="flex justify-between"><span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-primary" />Out</span><span className="amount tabular-nums">{usd(rows[hover].spent)}</span></div>
          <div className="mt-1 flex justify-between border-t pt-1 font-medium"><span>{rows[hover].net >= 0 ? 'Kept' : 'Short'}</span><span className="amount tabular-nums">{usd(Math.abs(rows[hover].net))}</span></div>
        </Readout>
      )}
    </div>
  );
}
