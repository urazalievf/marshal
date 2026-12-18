import * as React from 'react';
import { type State } from '@/lib/api';
import { type Insights } from '@/lib/insights';
import { MODEL_SERIES, modelColor, modelLabel } from '@/lib/models';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import { AREA_DOT, AREA_LABEL, AREA_ORDER } from '@/components/common';

// The instrument panel at the top of Today: what needs you, the agent slots, the PR pipeline, the runs and the week's
// limits. Each reads its own way, so the eye finds the one that moved.

function Cell({ label, value, unit, tone, foot, to, children, className }: {
  label: string; value?: React.ReactNode; unit?: string; tone?: 'signal'; foot?: React.ReactNode; to?: string;
  children?: React.ReactNode; className?: string;
}) {
  const body = (
    <>
      <div className="text-[12px] font-medium text-ink-muted">{label}</div>
      {value !== undefined && (
        <div className="mt-1.5 flex items-baseline gap-1.5">
          <span className={cn('text-[26px] leading-none sm:text-[30px] font-semibold tracking-[-0.035em] tabular-nums', tone === 'signal' ? 'text-signal' : 'text-white')}>{value}</span>
          {unit && <span className="text-[12.5px] text-ink-muted">{unit}</span>}
        </div>
      )}
      <div className="mt-auto pt-3.5">{children}</div>
      {foot && <div className="mt-2 truncate text-[11.5px] text-ink-muted">{foot}</div>}
    </>
  );
  const cls = cn('flex min-h-[124px] min-w-0 flex-col p-3.5 text-left shadow-[1px_0_0_var(--ink-line),0_1px_0_var(--ink-line)] sm:min-h-[148px] sm:p-4 md:p-5', className);
  return to ? (
    <a href={to} onClick={(e) => { e.preventDefault(); navigate(to); }}
      className={cn(cls, 'transition-colors hover:bg-white/[0.035] focus-visible:bg-white/[0.05]')}>{body}</a>
  ) : <div className={cls}>{body}</div>;
}

// Needs you: one segment per area, as wide as its share.
function AreaBar({ counts }: { counts: Record<string, number> }) {
  const areas = AREA_ORDER.filter((a) => counts[a]);
  if (!areas.length) return <div className="h-1.5 rounded-full bg-white/[0.08]" />;
  return (
    <>
      <div className="flex h-1.5 gap-[3px] overflow-hidden rounded-full">
        {areas.map((a) => <span key={a} className={cn('h-full rounded-full', AREA_DOT[a])} style={{ flexGrow: counts[a] }} />)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-ink-muted">
        {areas.slice(0, 3).map((a) => (
          <span key={a} className="inline-flex items-center gap-1.5"><span className={cn('size-1.5 rounded-full', AREA_DOT[a])} />{AREA_LABEL[a]} {counts[a]}</span>
        ))}
      </div>
    </>
  );
}

// Agents: one slot per agent that may run at once, lit in the running model's color.
function Slots({ state }: { state: State }) {
  const max = Math.max(1, state.budget?.maxParallel ?? 4);
  const running = state.agents.running.slice(0, max);
  return (
    <div className="flex gap-1.5" role="img" aria-label={`${running.length} of ${max} agent slots in use`}>
      {Array.from({ length: max }, (_, i) => {
        const a = running[i];
        return (
          <span key={i} title={a ? `${a.project}: ${a.kind}, ${modelLabel(a.model)}, ${a.minutes} min` : 'Free'}
            className={cn('relative h-7 flex-1 overflow-hidden rounded-[5px]', a ? 'slot-live' : 'bg-white/[0.06] ring-1 ring-white/[0.05] ring-inset')}
            style={a ? { background: `color-mix(in srgb, ${modelColor(a.model)} 70%, transparent)`, boxShadow: `0 0 16px -4px ${modelColor(a.model)}` } : undefined} />
        );
      })}
    </div>
  );
}

// The pipeline: a PR's five steps, lit where something waits.
const STEPS: [string, string][] = [['build', 'Build'], ['review', 'Review'], ['fix', 'Fix'], ['ci', 'CI'], ['merge', 'Merge']];
function Steps({ flow }: { flow: NonNullable<Insights['flow']> }) {
  const n = (id: string) => flow.find((s) => s.id === id)?.count ?? 0;
  const red = flow.find((s) => s.id === 'merge')?.red ?? 0;
  return (
    <div className="grid grid-cols-5 gap-1">
      {STEPS.map(([id, label]) => {
        const c = n(id);
        const warn = id === 'merge' && red > 0;
        return (
          <div key={id} className="min-w-0">
            <div className={cn('rounded-[5px] py-1 text-center text-[13px] leading-4 font-semibold tabular-nums ring-1 ring-inset',
              c ? (warn ? 'bg-signal/15 text-signal ring-signal/30' : 'bg-white/[0.1] text-white ring-white/[0.1]') : 'text-ink-faint ring-white/[0.05]')}>{c}</div>
            {/* Centered under its box, and free to be a little wider than it: a narrow panel never cuts a step's name. */}
            <div className="mt-1 flex justify-center"><span className="text-[9.5px] leading-3 whitespace-nowrap text-ink-muted">{label}</span></div>
          </div>
        );
      })}
    </div>
  );
}

// Runs: the last 14 days, today lit.
const total = (r: Record<string, number | null | string>) => MODEL_SERIES.reduce((n, s) => n + (Number(r[s.key]) || 0), 0);
function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-9 items-end gap-[3px]" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} className={cn('flex-1 rounded-[2px]', i === values.length - 1 ? 'bg-[#8db0f5]' : 'bg-white/25')}
          style={{ height: v ? `${Math.max(10, (v / max) * 100)}%` : '2px', opacity: v ? 1 : 0.5 }} />
      ))}
    </div>
  );
}

// The week's limits: runs on each capped model against its cap.
function Meters({ budget }: { budget: NonNullable<State['budget']> }) {
  const tiers = Object.keys(budget.caps).filter((t) => budget.caps[t] > 0);
  return (
    <div className="space-y-3">
      {tiers.map((t) => {
        const used = budget.weekRuns[t] || 0;
        const cap = budget.caps[t];
        const full = used >= cap;
        return (
          <div key={t}>
            <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
              <span className="inline-flex items-center gap-1.5 text-ink-fg"><span className="size-1.5 rounded-full" style={{ background: modelColor(t) }} />{modelLabel(t)}</span>
              <span className={cn('tabular-nums', full ? 'font-semibold text-signal' : 'text-ink-muted')}>{used} of {cap}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
              <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(100, (used / cap) * 100)}%`, background: full ? 'var(--signal)' : modelColor(t) }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Instruments({ state, insights, counts, total: needs, work }: {
  state: State; insights: Insights | null; counts: Record<string, number>; total: number; work: boolean;
}) {
  const running = state.agents.running;
  const max = state.budget?.maxParallel ?? 4;
  const flow = insights?.flow;
  const days = (insights?.budget?.runs ?? []).slice(-14).map(total);
  const week = days.slice(-7).reduce((a, b) => a + b, 0);
  const inFlight = flow ? STEPS.reduce((n, [id]) => n + (flow.find((s) => s.id === id)?.count ?? 0), 0) : 0;
  const merged = flow?.find((s) => s.id === 'merged')?.count ?? 0;
  const first = running[0];
  return (
    <section aria-label="At a glance" className="ink ink-grid overflow-hidden rounded-2xl shadow-[0_28px_56px_-32px_rgb(9_18_38/0.75)] ring-1 ring-black/10 dark:ring-white/[0.07]">
      {/* Phones: two across, the wide readouts on a row of their own. */}
      <div className="grid grid-flow-row-dense grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(196px,1fr))]">
        <Cell className="col-span-2 sm:col-span-1" label="Needs you" value={needs} tone={needs ? 'signal' : undefined} unit={needs === 1 ? 'thing' : 'things'}>
          <AreaBar counts={counts} />
        </Cell>
        {work && (
          <Cell label="Agents" value={running.length} unit={`of ${max} running`} to="/agents"
            foot={first ? `${first.project}, ${first.kind} on ${modelLabel(first.model)}, ${first.minutes} min` : 'All slots free'}>
            <Slots state={state} />
          </Cell>
        )}
        {work && flow && (
          <Cell className="col-span-2 sm:col-span-1" label="Pull requests" value={inFlight} unit="in flight" to="/work" foot={`${merged} merged today`}>
            <Steps flow={flow} />
          </Cell>
        )}
        {work && insights?.budget && (
          <Cell label="Agent runs" value={days[days.length - 1] ?? 0} unit="today" to="/budget" foot={`${week} in the last 7 days`}>
            <Spark values={days} />
          </Cell>
        )}
        {state.budget && Object.keys(state.budget.caps).length > 0 && (
          <Cell className="col-span-2 sm:col-span-1" label="This week's limits" to="/budget">
            <Meters budget={state.budget} />
          </Cell>
        )}
      </div>
    </section>
  );
}
