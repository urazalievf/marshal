import * as React from 'react';
import { ChevronRight, Network, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { navigate } from '@/lib/router';
import { Dot, Empty, PageHeader, type Tone } from '@/components/common';
import { modelColor, modelId, modelLabel } from '@/lib/models';
import { useInsights, whenLabel, type FlowStep, type OrgNode } from '@/lib/insights';

// Who works for whom: him, the chief he talks to, and under it his work, his life and what Marshal runs on its own.
// Every box says what it is doing now; a click opens its page.

const TONE: Record<OrgNode['state'], Tone> = { running: 'run', idle: 'ok', warn: 'warn', off: 'neutral', parked: 'neutral' };
const STATE: Partial<Record<OrgNode['state'], string>> = { running: 'Working now', warn: 'Needs you', off: 'Off', parked: 'Parked' };
const KIND: Record<string, string> = { build: 'Building', fix: 'Fixing', review: 'Reviewing', check: 'Checking', ask: 'Answering', design: 'Designing', plan: 'Planning' };

export function ModelChip({ model }: { model: string }) {
  return (
    <span title={modelId(model) || undefined} className="inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-px text-[11px] text-muted-foreground">
      <span className="size-2 rounded-full" style={{ background: modelColor(model) }} />
      {modelLabel(model)}
    </span>
  );
}

function when(n: OrgNode) {
  const last = whenLabel(n.last);
  const next = whenLabel(n.next);
  if (last && next) return `Last ran ${last}, next ${next}`;
  if (next) return `Next ${next}`;
  if (last) return `Last ran ${last}`;
  return null;
}

function prWords(p: NonNullable<OrgNode['prs']>) {
  const parts = [p.review && `${p.review} in review`, p.fix && `${p.fix} fixing`, p.merge && `${p.merge} to merge${p.red ? ` (${p.red} red on GitHub)` : ''}`].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

function NodeCard({ n, wide = false }: { n: OrgNode; wide?: boolean }) {
  const meta = STATE[n.state] && n.state !== 'running' ? STATE[n.state] : when(n);
  const prs = n.prs && prWords(n.prs);
  return (
    <button type="button" onClick={() => n.href && navigate(n.href)}
      className={cn('w-full surface px-3 py-2.5 text-left transition-[box-shadow,background-color] hover:bg-accent/30 hover:shadow-pop',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', n.state === 'running' && 'border-run/40',
        (n.state === 'off' || n.state === 'parked') && 'opacity-60', wide && 'py-3')}>
      <div className="flex items-center gap-2">
        <Dot tone={TONE[n.state]} pulse={n.state === 'running'} />
        <span className={cn('min-w-0 flex-1 truncate font-medium', wide ? 'text-[14px]' : 'text-[13px]')}>{n.label}</span>
        {n.model && <ModelChip model={n.model} />}
      </div>
      {n.sub && <p className="mt-1 text-[12px] leading-[1.45] text-muted-foreground">{n.sub}</p>}
      {(meta || n.flags?.length || n.week) ? (
        <p className="mt-1 text-[11.5px] text-muted-foreground">
          {[meta, n.week ? `${n.week} run${n.week === 1 ? '' : 's'} this week` : null, ...(n.flags || [])].filter(Boolean).join('; ')}
        </p>
      ) : null}
      {prs && <p className="mt-1 text-[11.5px] text-foreground/80">{prs}</p>}
      {n.running && n.running.length > 0 && (
        <ul className="mt-2 space-y-1.5 border-l-2 border-run/40 pl-2.5">
          {n.running.map((r, i) => (
            <li key={i} className="text-[12px] leading-[1.4]">
              <span className="flex items-center gap-1.5">
                <span className="font-medium">{KIND[r.kind] || r.kind}</span>
                <ModelChip model={r.model} />
                <span className="text-muted-foreground">{r.minutes} min</span>
              </span>
              {r.what && <span className="line-clamp-2 text-muted-foreground">{r.what}</span>}
            </li>
          ))}
        </ul>
      )}
    </button>
  );
}

const Stem = ({ className }: { className?: string }) => <div aria-hidden className={cn('mx-auto h-6 w-px bg-border', className)} />;

export function MapPage() {
  const { data, error } = useInsights();
  const org = data?.org;
  const cols = org?.branches.length || 1;
  const working = org ? org.branches.flatMap((b) => b.nodes).filter((n) => n.state === 'running').length + (org.chief.state === 'running' ? 1 : 0) : 0;
  return (
    <>
      <PageHeader title="Map" sub={org ? `Who works for whom. ${working ? `${working} working now.` : 'Nothing running right now.'}` : undefined} />
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1180px] px-4 pt-5 pb-12 md:px-8 md:pt-7">
          {!org ? (
            <Empty icon={<Network />} title={error ? 'Cannot load the map' : 'Loading the map'}>{error || ' '}</Empty>
          ) : (
            <>
              <div className="flex flex-col items-center">
                <div className="flex items-center gap-2 rounded-full border bg-card px-4 py-2 text-[13px] font-medium">
                  <UserRound className="size-4 text-primary" /> {org.you || 'You'}
                  <span className="font-normal text-muted-foreground">{org.you ? 'approves' : 'approve'} plans and merges</span>
                </div>
                <Stem />
                <div className="w-full max-w-sm"><NodeCard n={org.chief} wide /></div>
                <Stem className="hidden md:block" />
              </div>
              <div className={cn('relative mt-6 grid gap-8 md:mt-0 md:gap-5', cols === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
                <div aria-hidden className="absolute top-0 hidden h-px bg-border md:block" style={{ left: `${50 / cols}%`, right: `${50 / cols}%` }} />
                {org.branches.map((b) => (
                  <div key={b.id} className="flex flex-col">
                    <Stem className="hidden md:block" />
                    <h2 className="text-center text-[13px] font-semibold">
                      {b.label} <span className="font-normal text-muted-foreground">{b.nodes.length}</span>
                    </h2>
                    <ul className="relative mt-3 space-y-2.5 border-l pl-4">
                      {b.nodes.map((n) => (
                        <li key={n.id} className="relative before:absolute before:top-[18px] before:-left-4 before:h-px before:w-4 before:bg-border">
                          <NodeCard n={n} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// Where every PR stands, as steps from left to right; a click on a step lists what is in it.
export function PipelineFlow({ steps }: { steps: FlowStep[] }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const picked = steps.find((s) => s.id === open) || null;
  const main = steps.filter((s) => s.id !== 'needs');
  const needs = steps.find((s) => s.id === 'needs');
  const chip = (s: FlowStep) => (
    <button key={s.id} type="button" onClick={() => setOpen(open === s.id ? null : s.id)} aria-pressed={open === s.id} disabled={!s.count}
      className={cn('min-w-[88px] flex-1 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        s.count ? 'bg-card hover:bg-accent/40' : 'bg-transparent opacity-60', open === s.id && 'border-primary/50 bg-accent/50',
        s.id === 'after' && s.count > 0 && 'border-destructive/40', s.id === 'needs' && s.count > 0 && 'border-warn/50')}>
      <div className="text-[20px] leading-none font-semibold">{s.count}</div>
      <div className="mt-1 text-[11.5px] leading-tight text-muted-foreground">{s.label}</div>
      {s.red ? <div className="text-[11px] leading-tight text-warn">{s.red} red on GitHub</div> : null}
    </button>
  );
  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-stretch gap-1.5 md:flex-nowrap">
        {main.map((s, i) => (
          <React.Fragment key={s.id}>
            {i > 0 && <ChevronRight aria-hidden className="hidden size-3.5 shrink-0 self-center text-muted-foreground md:block" />}
            {chip(s)}
          </React.Fragment>
        ))}
        {needs && <div className="ml-0 md:ml-3 md:border-l md:pl-3 flex">{chip(needs)}</div>}
      </div>
      {picked && (
        <ul className="mt-2 divide-y rounded-md border bg-card text-[12.5px]">
          {picked.items.map((x, i) => (
            <li key={i} className="flex items-baseline gap-2 px-3 py-1.5">
              <span className="shrink-0 text-muted-foreground">{x.project}{x.number ? ` #${x.number}` : ''}</span>
              {x.url ? <a href={x.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">{x.title || x.url}</a>
                : <span className="min-w-0 flex-1 truncate">{x.title}</span>}
              {x.red && <span className="shrink-0 text-[11px] text-warn">red on GitHub</span>}
              {x.reason && <span className="shrink-0 truncate text-[11px] text-muted-foreground">{x.reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
