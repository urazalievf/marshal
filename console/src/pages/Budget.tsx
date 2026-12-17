import type { State } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PageHeader, Section } from '@/components/common';

function Meter({ label, value, max, hint }: { label: string; value: number; max?: number; hint?: string }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const tone = pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-warn' : 'bg-primary';
  return (
    <div className="rounded-lg border bg-card p-4">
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
      <PageHeader title="Budget" sub="This week, and this month's CI minutes" />
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1040px] px-4 pt-5 pb-10 md:px-8 md:pt-7">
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
              <div className="rounded-lg border bg-card p-4">
                <div className="text-xs text-muted-foreground">Claude Code sign-in</div>
                <div className="mt-1.5 text-[15px] font-semibold">{b.loginExpires ? `Expires ${b.loginExpires}` : 'Unknown'}</div>
                <div className="mt-2 text-xs text-muted-foreground">Renew in Terminal: claude, then /login.</div>
              </div>
              <div className="rounded-lg border bg-card p-4">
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
