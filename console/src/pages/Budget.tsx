import type { State } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PageHeader, Section } from '@/components/common';
import { ChartCard, Lines, MODEL_SERIES, StackedBars, num, pointsAsRows, type Series } from '@/components/charts';
import { dayLabel, useInsights, type DayRow } from '@/lib/insights';
import { SUBSCRIPTIONS } from '@/lib/models';

// The models that show up in these days, in their fixed order and colors.
const used = (rows: DayRow[]) => MODEL_SERIES.filter((s) => rows.some((r) => Number(r[s.key]) > 0));
const stackTable = (rows: DayRow[], series: Series[]) => ({ columns: ['Day', ...series.map((s) => s.label), 'Total'],
  rows: rows.map((r) => [dayLabel(r.day), ...series.map((s) => Number(r[s.key]) || 0), series.reduce((a, s) => a + (Number(r[s.key]) || 0), 0)]) });

function Trends() {
  const b = useInsights().data?.budget;
  if (!b) return null;
  const runs = used(b.runs);
  const tokens = used(b.tokens);
  const ci = b.ci.filter((p) => p.value != null);
  const ciSeries: Series[] = [{ key: 'value', label: 'Projected minutes', color: 'var(--series-1)' }];
  const others = b.providers ? used(b.providers.tokens) : [];
  return (
    <Section title="Trends">
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Agent runs per day" sub="Last 30 days, by model" series={runs} table={stackTable(b.runs, runs)}
          empty={runs.length ? null : 'No agent runs in the last 30 days.'}>
          <StackedBars rows={b.runs} series={runs} unit="runs" />
        </ChartCard>
        <ChartCard title="Output tokens per day" sub="Last 7 days, in thousands, by model" series={tokens} table={stackTable(b.tokens, tokens)}
          empty={tokens.length ? null : 'No usage read in the last 7 days.'}>
          <StackedBars rows={b.tokens} series={tokens} unit="K tokens" />
        </ChartCard>
        <ChartCard className="lg:col-span-2" title="CI minutes this month, projected" sub={`Where the month is heading, against the ${num(b.ciFree)} free minutes. One point a day.`}
          table={{ columns: ['Day', 'Projected minutes'], rows: ci.map((p) => [dayLabel(p.day), p.value]) }}
          empty={ci.length ? null : 'Fills in from today, one point a day.'}>
          <Lines rows={pointsAsRows(b.ci)} series={ciSeries} integer refLine={{ value: b.ciFree, label: 'Free' }} />
        </ChartCard>
        {others.length > 0 && b.providers && (
          <ChartCard className="lg:col-span-2" title="Other companies' models" series={others} table={stackTable(b.providers.tokens, others)}
            sub={`Tokens per day, last 7 days, in thousands. ${others.map((s) => `${s.label}: ${b.providers!.calls[s.key] || 0} calls${SUBSCRIPTIONS.has(s.key) ? ' on your plan, no cost' : b.providers!.cost[s.key] ? `, $${b.providers!.cost[s.key].toFixed(2)}` : ''}`).join('; ')}.`}>
            <StackedBars rows={b.providers.tokens} series={others} unit="K tokens" />
          </ChartCard>
        )}
      </div>
    </Section>
  );
}

function Meter({ label, value, max, hint }: { label: string; value: number; max?: number; hint?: string }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const tone = pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-warn' : 'bg-primary';
  return (
    <div className="surface p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="text-2xl font-semibold tracking-tight tabular-nums">{value.toLocaleString()}</span>
        {max !== undefined && <span className="text-[13px] text-muted-foreground tabular-nums">/ {max.toLocaleString()}</span>}
      </div>
      {max !== undefined && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full rounded-full', tone)} style={{ width: `${pct}%` }} />
        </div>
      )}
      {hint && <div className="mt-2 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function BudgetPage({ state }: { state: State }) {
  const b = state.budget;
  if (!b) return null;
  const tokens = Object.entries(b.tokens).sort((a, c) => c[1] - a[1]);
  return (
    <>
      <PageHeader title="Budget" sub="Runs, tokens and CI minutes: the trend, this week and this month" />
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-4 pt-5 pb-10 md:px-8 md:pt-7">
          <Trends />
          <Section title="Agent runs, last 7 days">
            <div className="grid gap-3 sm:grid-cols-3">
              <Meter label="Fable runs" value={b.weekRuns.fable || 0} max={b.caps.fable} hint="Reviews, design and plans. At the cap, reviews go to Sonnet, design and plans to Opus." />
              <Meter label="Sonnet runs" value={b.weekRuns.sonnet || 0} hint="Reviews and PR checks once Fable is at its cap." />
              <Meter label="Opus runs" value={b.weekRuns.opus || 0} max={b.caps.opus} hint="Builds, fixes and questions." />
              <Meter label="Haiku runs" value={b.weekRuns.haiku || 0} hint={`Inbox sorting. Up to ${b.maxParallel} agents at once.`} />
            </div>
          </Section>
          <Section title="Output tokens, last 7 days (thousands)">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {tokens.length === 0 && <div className="text-xs text-muted-foreground">No usage read yet.</div>}
              {tokens.map(([model, k]) => <Meter key={model} label={model[0].toUpperCase() + model.slice(1)} value={k} />)}
            </div>
          </Section>
          <Section title="GitHub Actions and sign-in">
            <div className="grid gap-3 sm:grid-cols-3">
              <Meter label="CI minutes projected this month" value={b.ci?.projected ?? 0} max={1500}
                hint={b.ci?.over75 ? 'Past 75%: autopilot and fixes are paused.' : 'Private repos share 2,000 free minutes, then the $35 budget.'} />
              <div className="surface p-4">
                <div className="text-xs text-muted-foreground">Claude Code sign-in</div>
                <div className="mt-1.5 text-[15px] font-semibold">{b.loginExpires ? `Expires ${b.loginExpires}` : 'Unknown'}</div>
                <div className="mt-2 text-xs text-muted-foreground">Renew in Terminal: claude, then /login.</div>
              </div>
              <div className="surface p-4">
                <div className="text-xs text-muted-foreground">Last check</div>
                <div className="mt-1.5 text-[15px] font-semibold">{state.checkedAt || 'Not yet'}</div>
                <div className="mt-2 text-xs text-muted-foreground">{state.problems.length ? state.problems.join(' · ') : 'No problems.'}</div>
              </div>
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
