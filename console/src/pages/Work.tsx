import * as React from 'react';
import { Check, ChevronRight, Compass, GitPullRequest, ListChecks, Pencil, Plus, RefreshCw, SkipForward } from 'lucide-react';
import { api, type PlanTask, type Pipeline, type State } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/sheet';
import { Input, Textarea } from '@/components/ui/textarea';
import { act, Empty, ExtLink, KindBadge, PageHeader, Row, Section, Table, type Tone } from '@/components/common';
import { PageTabs, TabPages, useTab, type TabDef } from '@/components/tabs';
import { isOwner, useMe } from '@/lib/me';
import { Priorities } from '@/pages/Priorities';
import { PipelineFlow } from '@/pages/Map';
import { useInsights } from '@/lib/insights';
import { ProjectMark } from '@/components/marks';

const KINDS = ['build', 'review', 'design', 'plan', 'ask'];
const TASK_TONE: Record<string, Tone> = { proposed: 'warn', queued: 'run', started: 'run', done: 'ok', blocked: 'warn', failed: 'bad', skipped: 'neutral' };
const TASK_LABEL: Record<string, string> = { proposed: 'Needs approval', queued: 'Queued', started: 'Working', done: 'Done', blocked: 'Blocked', failed: 'Failed', skipped: 'Skipped' };
const MODEL_FOR: Record<string, string> = { build: 'opus', ask: 'opus', review: 'fable', design: 'fable', plan: 'fable' };

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}
      className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
      {options.map((o) => <option key={o.value} value={o.value} className="bg-popover">{o.label}</option>)}
    </select>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block space-y-1.5"><span className="text-xs font-medium text-muted-foreground">{label}</span>{children}</label>;
}

function EditTask({ task, onClose, refresh }: { task: PlanTask; onClose: () => void; refresh: () => void }) {
  const [title, setTitle] = React.useState(task.title);
  const [instruction, setInstruction] = React.useState(task.instruction);
  const [kind, setKind] = React.useState(task.kind);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Edit task ${task.n} · ${task.name}`}>
      <div className="space-y-3">
        <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Kind"><Select value={kind} onChange={setKind} options={KINDS.filter((k) => k !== 'ask').map((k) => ({ value: k, label: k }))} /></Field>
        <Field label="What the agent should do"><Textarea rows={6} value={instruction} onChange={(e) => setInstruction(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => act(api.post('/api/plan/edit', { n: task.n, title, instruction, kind }), 'Saved', () => { refresh(); onClose(); })}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}

function NewTask({ state, onClose, refresh }: { state: State; onClose: () => void; refresh: () => void }) {
  const projects = state.projects.filter((p) => p.active);
  const [project, setProject] = React.useState(projects[0]?.id || '');
  const [kind, setKind] = React.useState('build');
  const [text, setText] = React.useState('');
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New task">
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Project"><Select value={project} onChange={setProject} options={projects.map((p) => ({ value: p.id, label: p.name }))} /></Field>
          <Field label="Kind"><Select value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: `${k} · ${MODEL_FOR[k]}` }))} /></Field>
        </div>
        <Field label="What to do"><Textarea rows={5} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Fix the login colour on the sign-in page" /></Field>
        <p className="text-xs text-muted-foreground">Starts an agent now. Its PR is reviewed before it reaches you.</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!text.trim()} onClick={() => act(api.post<{ id: string; status: string; error: string | null }>('/api/send', { project, kind, text }),
            (r) => (r.status === 'running' ? `Started run ${r.id}` : `Could not start: ${r.error}`), () => { refresh(); onClose(); })}>Start</Button>
        </div>
      </div>
    </Modal>
  );
}

const STEPS = ['Review', 'Fix', 'Ready', 'Merged'];
const stepOf = (e: Pipeline) => ({ 'review-due': 0, reviewing: 0, 'fix-due': 1, fixing: 1, ready: 2, waiting: 2, needs: -1, merged: 3 } as Record<string, number>)[e.stage] ?? 0;
const STAGE: Record<string, { label: string; tone: Tone }> = {
  'review-due': { label: 'Review queued', tone: 'neutral' }, reviewing: { label: 'In review', tone: 'run' },
  'fix-due': { label: 'Fix queued', tone: 'neutral' }, fixing: { label: 'Fixing', tone: 'run' },
  ready: { label: 'Waiting on CI', tone: 'run' }, waiting: { label: 'Ready for you', tone: 'ok' },
  needs: { label: 'Needs you', tone: 'warn' }, merged: { label: 'Merged', tone: 'ok' },
};

function Stepper({ e }: { e: Pipeline }) {
  const at = stepOf(e);
  return (
    <div className="flex items-center gap-1">
      {STEPS.map((s, i) => (
        <React.Fragment key={s}>
          <span className={cn('h-1.5 w-7 rounded-full', at < 0 ? 'bg-warn/50' : i < at || e.stage === 'merged' ? 'bg-ok' : i === at ? 'bg-run' : 'bg-muted')} />
        </React.Fragment>
      ))}
    </div>
  );
}

function PipelineRow({ e, name }: { e: Pipeline; name: string }) {
  const [open, setOpen] = React.useState(false);
  const st = STAGE[e.stage] || { label: e.stage, tone: 'neutral' as Tone };
  const detail = e.reason || e.note || (e.stage === 'merged' ? `Merged by ${e.mergedBy === 'marshal' ? 'Marshal' : 'you'} ${e.mergedAt || ''}` : e.safe);
  return (
    <div className="border-b last:border-b-0">
      <Row onClick={() => setOpen(!open)}>
        <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
        <GitPullRequest className={cn('size-4 shrink-0', e.stage === 'merged' ? 'text-primary' : 'text-ok')} />
        <div className="min-w-0 flex-1">
          <div className="truncate"><ExtLink href={e.pr} className="font-medium">{e.title || `#${e.number}`}</ExtLink></div>
          <div className="truncate text-xs text-muted-foreground">{name} #{e.number}{detail ? ` · ${detail}` : ''}</div>
        </div>
        <span className="hidden md:contents"><Stepper e={e} /></span>
        <span className="hidden w-14 text-right text-xs text-muted-foreground tabular-nums md:inline">round {e.round}</span>
        <Badge tone={st.tone} className="justify-center md:w-[104px]">{st.label}</Badge>
      </Row>
      {open && (
        <div className="space-y-2 bg-muted/30 px-4 py-3 text-[12.5px] md:px-12">
          {e.safe && <div><span className="text-muted-foreground">Reviewer: </span>{e.safe}</div>}
          {e.findings.length > 0 && (
            <div>
              <div className="text-muted-foreground">Findings</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{e.findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
          )}
          {e.checks && <div><span className="text-muted-foreground">CI: </span>{e.checks}</div>}
          <div className="text-muted-foreground">Updated {e.updated}</div>
        </div>
      )}
    </div>
  );
}

// Who merges by itself, in words: "Website and Docs merge themselves; the rest wait for you."
const autoNames = (state: State) => {
  const n = state.projects.filter((p) => p.autoMerge && p.active && !p.locked).map((p) => p.name);
  if (!n.length) return 'Every PR waits for you to merge it.';
  const list = n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0];
  return `${list} ${n.length > 1 ? 'merge themselves' : 'merges itself'}; the rest wait for you.`;
};

export function WorkPage({ state, refresh }: { state: State; refresh: () => void }) {
  const me = useMe();
  const [editing, setEditing] = React.useState<PlanTask | null>(null);
  const [adding, setAdding] = React.useState(false);
  const plan = state.plan;
  const proposed = plan?.tasks.filter((t) => t.status === 'proposed') ?? [];
  const name = (id: string) => state.projects.find((p) => p.id === id)?.name || id;
  const active = state.pipelines.filter((e) => e.stage !== 'merged');
  const merged = state.pipelines.filter((e) => e.stage === 'merged').slice(0, 10);
  const flow = useInsights().data?.flow;
  const needs = active.filter((e) => e.stage === 'needs' || e.stage === 'waiting').length;
  const tabs: TabDef[] = [
    { id: 'plan', label: 'Plan', icon: ListChecks, count: proposed.length || undefined, signal: proposed.length > 0 },
    { id: 'prs', label: 'Pull requests', icon: GitPullRequest, count: active.length || undefined, signal: needs > 0 },
    ...(isOwner(me) ? [{ id: 'priorities', label: 'Priorities', icon: Compass }] : []),
  ];
  const tab = useTab('/work', tabs);
  return (
    <>
      <PageHeader title="Work" sub={plan ? `Plan for ${plan.day}` : 'No plan yet today'}>
        <Button size="sm" variant="secondary" disabled={state.ceoRunning}
          onClick={() => act(api.post('/api/plan/now'), 'Planning again; this takes about a minute', refresh)}>
          <RefreshCw className={cn(state.ceoRunning && 'animate-spin')} /> {state.ceoRunning ? 'Planning…' : 'Plan again'}
        </Button>
        <Button size="sm" onClick={() => setAdding(true)}><Plus /> New task</Button>
      </PageHeader>
      <PageTabs base="/work" tabs={tabs} active={tab} title="Work" />
      <TabPages active={tab} pages={{
        plan: () => (
          <Section title="Today's plan" count={plan?.tasks.length ?? 0} className="mb-0"
            action={proposed.length > 0 && (
              <Button size="sm" onClick={() => act(api.post('/api/plan/approve', { nums: 'all' }), `Approved ${proposed.length}`, refresh)}>
                <Check /> Approve all {proposed.length}
              </Button>
            )}>
            {plan?.summary && <p className="mb-3 max-w-3xl text-[13px] text-muted-foreground">{plan.summary}</p>}
            {!plan || plan.tasks.length === 0 ? (
              <Empty title="No plan yet" icon={<RefreshCw />}>The planner lines up the day each morning. Plan again to do it now.</Empty>
            ) : (
              <Table>
                {plan.tasks.map((t) => (
                  // One grid from md up, so the kind, issue, status and buttons sit in the same column on every row.
                  <div key={t.n} className={cn('grid min-h-11 grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-b px-4 py-3 last:border-b-0',
                    'md:grid-cols-[20px_26px_minmax(0,1fr)_128px_40px_104px_148px] md:py-2', t.status === 'skipped' && 'opacity-55')}>
                    <span className="text-right text-xs text-muted-foreground tabular-nums">{t.n}</span>
                    <ProjectMark id={t.project} name={t.name} size={26} className="hidden md:inline-grid" />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{t.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {t.name}{t.why ? ` · ${t.why}` : ''}{t.error ? ` · ${t.error}` : ''}
                      </div>
                    </div>
                    <div className="col-start-2 flex flex-wrap items-center gap-2 md:contents">
                      <span className="flex"><KindBadge kind={t.kind} model={MODEL_FOR[t.kind]} /></span>
                      <span className={cn('text-xs', !t.issueUrl && 'hidden md:block')}>{t.issueUrl && <ExtLink href={t.issueUrl} className="text-muted-foreground">issue</ExtLink>}</span>
                      <Badge tone={TASK_TONE[t.status] || 'neutral'} className="justify-center md:w-full">{TASK_LABEL[t.status] || t.status}</Badge>
                      <div className="ml-auto flex justify-end gap-1 md:ml-0">
                        {t.status === 'proposed' && (
                          <>
                            <Button size="xs" onClick={() => act(api.post('/api/plan/approve', { nums: [t.n] }), `Approved ${t.n}`, refresh)}>Approve</Button>
                            <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setEditing(t)}><Pencil /></Button>
                            <Button size="icon-sm" variant="ghost" aria-label="Skip" onClick={() => act(api.post('/api/plan/skip', { nums: [t.n] }), `Skipped ${t.n}`, refresh)}><SkipForward /></Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </Table>
            )}
          </Section>
        ),
        prs: () => (
            <>
              <Section title="In review" count={active.length}>
                {flow && <PipelineFlow steps={flow} />}
                <p className="mb-3 text-xs text-muted-foreground">
                  Every PR an agent opens gets a second agent's review, up to two rounds of fixes, then CI. {autoNames(state)}{state.autoMergeOn ? '' : ' Auto-merge is switched off for all projects.'}
                </p>
                {active.length === 0 ? (
                  <Empty title="Nothing in review" icon={<GitPullRequest />}>PRs from new agent runs show up here.</Empty>
                ) : (
                  <Table>{active.map((e) => <PipelineRow key={e.pr} e={e} name={name(e.project)} />)}</Table>
                )}
              </Section>
              {merged.length > 0 && (
                <Section title="Recently merged" count={merged.length} className="mb-0">
                  <Table>{merged.map((e) => <PipelineRow key={e.pr} e={e} name={name(e.project)} />)}</Table>
                </Section>
              )}
            </>
        ),
        priorities: () => (
<Priorities />
        ),
      }} />
      {editing && <EditTask task={editing} onClose={() => setEditing(null)} refresh={refresh} />}
      {adding && <NewTask state={state} onClose={() => setAdding(false)} refresh={refresh} />}
    </>
  );
}
