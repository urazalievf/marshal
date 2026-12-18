import { ExternalLink, GitPullRequest, Lock } from 'lucide-react';
import { api, type ProjectRow, type State } from '@/lib/api';
import { Switch } from '@/components/ui/switch';
import { Tip } from '@/components/ui/tooltip';
import { act, Dot, ExtLink, PageHeader, Section } from '@/components/common';
import { WeekBars, num } from '@/components/charts';
import { useInsights, type ProjectStat } from '@/lib/insights';
import { ProjectMark } from '@/components/marks';
import { cn } from '@/lib/utils';

// Per project over Marshal's reviewed PRs: merged per week (8 weeks), and over 30 days the time to merge, review rounds
// and where CI passed.
function Going({ stats }: { stats: ProjectStat[] }) {
  const shown = stats.filter((s) => s.merged30 || s.open || s.perWeek.some(Boolean));
  if (!shown.length) return null;
  const ci = (c: ProjectStat['ci']) => [c.github && `${c.github} on GitHub`, c.here && `${c.here} here`, c.none && `${c.none} none`].filter(Boolean).join(', ') || 'none';
  return (
    <Section title="How projects are going" count={shown.length}>
      <div className="scrollbar-thin overflow-x-auto surface">
        <table className="w-full min-w-[640px] text-[12.5px]">
          <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Project</th>
              <th className="px-2 py-2 text-left font-medium">Merged per week</th>
              <th className="px-2 py-2 text-right font-medium">Merged, 30 days</th>
              <th className="px-2 py-2 text-right font-medium">Hours to merge</th>
              <th className="px-2 py-2 text-right font-medium">Review rounds</th>
              <th className="px-2 py-2 text-left font-medium">CI passed</th>
              <th className="px-4 py-2 text-right font-medium">Open now</th>
            </tr>
          </thead>
          <tbody className="divide-y tabular-nums">
            {shown.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-2 font-medium"><span className="flex items-center gap-2.5"><ProjectMark id={s.id} name={s.name} />{s.name}</span></td>
                <td className="px-2 py-2"><WeekBars values={s.perWeek} /></td>
                <td className="px-2 py-2 text-right">{s.merged30}</td>
                <td className="px-2 py-2 text-right" title="Median, from the PR opening to its merge">{num(s.hoursToMerge)}</td>
                <td className="px-2 py-2 text-right" title="Average reviews before it was ready">{num(s.rounds)}</td>
                <td className="px-2 py-2 text-muted-foreground">{ci(s.ci)}</td>
                <td className="px-4 py-2 text-right">{s.open}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

const CHECK_TONE = { pass: 'ok', fail: 'bad', pending: 'run', none: 'neutral' } as const;

function Toggle({ p, field, label, refresh, disabled }: {
  p: ProjectRow; field: 'active' | 'autopilot' | 'autoMerge'; label: string; refresh: () => void; disabled?: boolean;
}) {
  return (
    <div className="flex w-[60px] md:w-[92px] justify-center">
      <Switch aria-label={`${label} for ${p.name}`} checked={p[field]} disabled={disabled}
        onCheckedChange={(v) => act(api.post(`/api/projects/${p.id}`, { [field]: v }), `${p.name}: ${label.toLowerCase()} ${v ? 'on' : 'off'}`, refresh)} />
    </div>
  );
}

export function ProjectsPage({ state, refresh }: { state: State; refresh: () => void }) {
  const list = [...state.projects].sort((a, b) => Number(b.active) - Number(a.active));
  const stats = useInsights().data?.projects;
  const head = (t: string, tip: string) => (
    <Tip label={tip}><span className="w-[60px] md:w-[92px] cursor-default text-center">{t}</span></Tip>
  );
  return (
    <>
      <PageHeader title="Projects" sub={`${state.projects.filter((p) => p.active).length} active`} />
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-4 pt-5 pb-10 md:px-8 md:pt-7">
          {stats && <Going stats={stats} />}
          <Section title="All projects" count={list.length}>
            <div className="overflow-hidden surface">
              <div className="flex h-9 items-center gap-2 border-b bg-muted/40 px-3 text-[11px] font-medium text-muted-foreground md:gap-3 md:px-4">
                <span className="flex-1">Project</span>
                <span className="hidden w-[220px] md:inline">Open PRs</span>
                {head('Active', 'Parked projects get no agents')}
                {head('Autopilot', 'Start the next batch of issues after each merge')}
                {head('Auto-merge', 'Marshal merges PRs that passed review and CI')}
              </div>
              {list.map((p) => (
                <div key={p.id} className="flex min-h-12 items-center gap-2 border-b px-3 py-2 last:border-b-0 md:gap-3 md:px-4">
                  <span className="relative shrink-0">
                    <ProjectMark id={p.id} name={p.name} size={30} className={cn('rounded-[8px]', !p.active && 'opacity-45 grayscale')} />
                    <Dot tone={!p.active ? 'neutral' : p.running ? 'run' : 'ok'} pulse={p.running > 0} className="absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-card" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{p.name}</span>
                      {p.repoUrl && (
                        <a href={p.repoUrl} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" aria-label="Repository">
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                      {p.running > 0 && <span className="text-[11px] text-run">{p.running} running</span>}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {p.kind === 'vault' ? 'Notes in the vault' : p.lastRun ? `${p.lastRun.kind}: ${p.lastRun.summary}` : 'No runs yet'}
                    </div>
                  </div>
                  <div className="hidden w-[220px] flex-wrap gap-1.5 md:flex">
                    {p.prs.length === 0 && <span className="text-xs text-muted-foreground">None</span>}
                    {p.prs.slice(0, 4).map((pr) => (
                      <Tip key={pr.url} label={`${pr.title} · checks ${pr.checks}`}>
                        <span>
                          <ExtLink href={pr.url} className="inline-flex items-center gap-1 rounded border bg-muted/40 px-1.5 text-[11px]">
                            <GitPullRequest className="size-3" />#{pr.number}
                            <Dot tone={CHECK_TONE[pr.checks as keyof typeof CHECK_TONE] || 'neutral'} className="size-1.5" />
                          </ExtLink>
                        </span>
                      </Tip>
                    ))}
                  </div>
                  <Toggle p={p} field="active" label="Active" refresh={refresh} />
                  <Toggle p={p} field="autopilot" label="Autopilot" refresh={refresh} disabled={p.kind !== 'code'} />
                  {p.locked ? (
                    <Tip label={`${p.name} always waits for your merge`}>
                      <div className="flex w-[60px] md:w-[92px] justify-center text-muted-foreground"><Lock className="size-3.5" /></div>
                    </Tip>
                  ) : <Toggle p={p} field="autoMerge" label="Auto-merge" refresh={refresh} disabled={p.kind !== 'code'} />}
                </div>
              ))}
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
