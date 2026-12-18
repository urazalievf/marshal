import * as React from 'react';
import { Bot, Square, SquareTerminal, Check } from 'lucide-react';
import { api, type RecentAgent, type RunningAgent, type State } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { act, Dot, Empty, ExtLink, KindBadge, PageHeader, prLabel, Row, Section, Table, type Tone } from '@/components/common';
import { ProjectMark } from '@/components/marks';

const STATUS: Record<string, { tone: Tone; label: string }> = {
  done: { tone: 'ok', label: 'Done' }, blocked: { tone: 'warn', label: 'Blocked' }, failed: { tone: 'bad', label: 'Failed' },
  ended: { tone: 'warn', label: 'No report' }, stopped: { tone: 'neutral', label: 'Stopped' },
};
const KIND_LABEL: Record<string, string> = { check: 'PR review', fix: 'PR fix' };
const mins = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`);

type Selected = { kind: 'running'; a: RunningAgent } | { kind: 'recent'; a: RecentAgent };

function Log({ id }: { id: string }) {
  const [text, setText] = React.useState('Loading…');
  const ref = React.useRef<HTMLPreElement>(null);
  const busy = React.useRef(false);
  React.useEffect(() => {
    let alive = true;
    const load = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await api.get<{ text: string }>(`/api/runs/${id}/log`);
        if (alive) setText(r.text);
      } catch (e) {
        if (alive) setText(String(e));
      } finally {
        busy.current = false;
      }
    };
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [id]);
  React.useEffect(() => {
    const el = ref.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <pre ref={ref} className="scrollbar-thin min-h-0 flex-1 overflow-auto bg-muted/40 px-5 py-4 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap text-muted-foreground">
      {text}
    </pre>
  );
}

function Detail({ sel, name, onClose, refresh }: { sel: Selected; name: string; onClose: () => void; refresh: () => void }) {
  const a = sel.a;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={`${name} · ${KIND_LABEL[a.kind] || a.kind}`} description={`Run ${a.id} · ${a.model}`}>
        <div className="space-y-3 border-b px-5 py-4 text-[13px]">
          <div className="whitespace-pre-wrap">{sel.kind === 'running' ? sel.a.instruction : sel.a.summary}</div>
          {sel.kind === 'recent' && sel.a.prUrl && <ExtLink href={sel.a.prUrl} className="text-primary">{prLabel(sel.a.prUrl)}</ExtLink>}
          <div className="flex flex-wrap gap-2 pt-1">
            {sel.kind === 'running' && (
              <Button size="sm" variant="destructive" onClick={() => act(api.post(`/api/runs/${a.id}/stop`), 'Stopped; its worktree is kept', () => { refresh(); onClose(); })}>
                <Square /> Stop
              </Button>
            )}
            {sel.kind === 'running' && sel.a.canOpen && (
              <Button size="sm" variant="secondary" onClick={() => act(api.post(`/api/runs/${a.id}/open`), 'Opened in Terminal')}>
                <SquareTerminal /> Open in Terminal
              </Button>
            )}
            {sel.kind === 'recent' && !sel.a.acked && (
              <Button size="sm" variant="secondary" onClick={() => act(api.post(`/api/runs/${a.id}/ack`), 'Dismissed', () => { refresh(); onClose(); })}>
                <Check /> Dismiss
              </Button>
            )}
          </div>
        </div>
        {sel.kind === 'running' ? <Log id={a.id} /> : <div className="p-5 text-xs text-muted-foreground">Finished {sel.a.ended}.</div>}
      </SheetContent>
    </Sheet>
  );
}

export function AgentsPage({ state, refresh }: { state: State; refresh: () => void }) {
  const [sel, setSel] = React.useState<Selected | null>(null);
  const name = (id: string) => state.projects.find((p) => p.id === id)?.name || id;
  const { running, recent } = state.agents;
  return (
    <>
      <PageHeader title="Agents" sub={`${running.length} running${state.budget ? ` · up to ${state.budget.maxParallel} at once` : ''}`} />
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-4 pt-5 pb-10 md:px-8 md:pt-7">
          <Section title="Running" count={running.length}>
            {running.length === 0 ? (
              <Empty title="No agents running" icon={<Bot />}>Approve today's plan or tell the chief what to do.</Empty>
            ) : (
              <Table>
                {running.map((a) => (
                  <Row key={a.id} onClick={() => setSel({ kind: 'running', a })}>
                    <Dot tone={a.stuck ? 'warn' : 'run'} pulse={!a.stuck} />
                    <ProjectMark id={a.project} name={name(a.project)} />
                    <span className="w-24 shrink-0 truncate font-medium md:w-32">{name(a.project)}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{a.instruction}</span>
                    <span className="hidden sm:contents"><KindBadge kind={KIND_LABEL[a.kind] || a.kind} model={a.model} /></span>
                    <span className="w-16 text-right text-xs text-muted-foreground tabular-nums">{mins(a.minutes)}</span>
                  </Row>
                ))}
              </Table>
            )}
          </Section>
          <Section title="Recent" count={recent.length}>
            {recent.length === 0 ? (
              <Empty title="No finished runs yet" />
            ) : (
              <Table>
                {recent.map((a) => {
                  const st = STATUS[a.status] || { tone: 'neutral' as Tone, label: a.status };
                  return (
                    <Row key={a.id} onClick={() => setSel({ kind: 'recent', a })} className={a.acked ? 'opacity-60' : ''}>
                      <Dot tone={st.tone} />
                      <ProjectMark id={a.project} name={name(a.project)} />
                      <span className="w-24 shrink-0 truncate font-medium md:w-32">{name(a.project)}</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{a.summary}</span>
                      {a.prUrl && <ExtLink href={a.prUrl} className="hidden shrink-0 text-xs text-muted-foreground lg:inline">{prLabel(a.prUrl)}</ExtLink>}
                      <span className="hidden sm:contents"><KindBadge kind={KIND_LABEL[a.kind] || a.kind} model={a.model} /></span>
                      <Badge tone={st.tone} className="shrink-0 justify-center md:w-[76px]">{st.label}</Badge>
                      <span className="hidden w-[132px] shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground md:inline">{a.ended}</span>
                    </Row>
                  );
                })}
              </Table>
            )}
          </Section>
        </div>
      </div>
      {sel && <Detail sel={sel} name={name(sel.a.project)} onClose={() => setSel(null)} refresh={refresh} />}
    </>
  );
}
