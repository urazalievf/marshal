import * as React from 'react';
import { Check, ExternalLink, GitMerge, Trash2, TriangleAlert, X } from 'lucide-react';
import { api, type Waiting } from '@/lib/api';
import { cn } from '@/lib/utils';
import { canAct, isOwner, useMe } from '@/lib/me';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { act, Dot, Linkify, shortUrl, Tag } from '@/components/common';
import { ProjectMark } from '@/components/marks';

// What needs him (or whoever he shares Marshal with): one row per thing, answered in one click where it can be.

export const LIFE = /^(life|ask):/;

// What each kind of item can be answered with, in one click.
const CI_DONE: Record<string, string> = { 'Fix it': 'A fix run started', 'Run it here': 'It runs on this Mac now',
  'Run again on GitHub': 'It runs again on GitHub', dismissed: 'Left alone' };
export function useItem(w: Waiting, refresh: () => void) {
  const runId = w.key.startsWith('run:') ? w.key.split(':')[1] : null;
  const fromAgent = Boolean(runId) && /^run:[^:]+:\d+$/.test(w.key);
  const id = w.key.replace(/^(life|ask):/, '');
  const ci = (choice: string) => act(api.post('/api/ci', { key: w.key, choice }), CI_DONE[choice] || 'Done', refresh);
  const ask = (how: string, answer?: string) => act(api.post('/api/asks', { key: w.key, how, answer }), how === 'dismissed' ? 'Dropped' : 'Noted. The agent takes it from here.', refresh);
  return {
    answer: w.key.startsWith('ask:') ? (a: string) => act(api.post('/api/life/question', { id, answer: a }), 'Decided', refresh)
      : fromAgent ? (a: string) => ask('answered', a) : w.key.startsWith('ci:') ? ci : null,
    done: fromAgent ? () => ask('done') : w.key.startsWith('life:') ? () => act(api.post('/api/life/item', { id, action: 'done' }), 'Done', refresh) : null,
    again: w.key.startsWith('pipe:') ? () => act(api.post('/api/pipelines/again', { url: w.url }), 'The agents go round once more', refresh) : null,
    clean: w.key.startsWith('tidy:') ? () => act(api.post('/api/cleanup', { action: 'trash' }), 'Moved to the Trash', refresh) : null,
    drop: fromAgent ? () => ask('dismissed')
      : runId ? () => act(api.post(`/api/runs/${runId}/ack`), 'Dropped', refresh)
      : /^(pipe|hold|draft):/.test(w.key) ? () => act(api.post('/api/pipelines/ack', { url: w.url }), 'Dropped', refresh)
      : w.key.startsWith('life:') ? () => act(api.post('/api/life/item', { id, action: 'dismissed' }), 'Dropped', refresh)
      : w.key.startsWith('tidy:') ? () => act(api.post('/api/cleanup', { action: 'keep' }), 'Kept', refresh)
      : w.key.startsWith('ci:') ? () => ci('dismissed') : null,
  };
}

export function NeedsItem({ w, refresh, tag = true }: { w: Waiting; refresh: () => void; tag?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [own, setOwn] = React.useState('');
  const me = useMe();
  const mine = canAct(me, w.area);
  const all = useItem(w, refresh);
  // Worktrees on this Mac are the owner's alone, whoever else may act on Projects.
  const tidy = w.key.startsWith('tidy:');
  const none = { answer: null, done: null, again: null, drop: null, clean: null };
  const can = mine && (!tidy || isOwner(me)) ? all : none;
  const options = w.options || [];
  // "Project: what did …": the project leads, as its mark and its name.
  const lead = w.project ? /^([^:\n]{1,32}): ([\s\S]+)$/.exec(w.text) : null;
  const actions = options.length > 0 || (can.done && !w.batch) || can.again || can.clean;
  return (
    <div className="group px-4 py-3 hover:bg-accent/30 md:py-2.5">
      <div className="flex flex-col gap-2.5 md:flex-row md:items-start md:gap-4">
        <div className="flex min-w-0 flex-1 gap-2.5">
          {lead && w.project ? (
            <span className="relative mt-px h-fit">
              <ProjectMark id={w.project} name={lead[1].replace(/\s+#\d+$/, '')} />
              {(w.urgent || !w.batch) && <span className={cn('absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-card', w.urgent ? 'bg-destructive' : 'bg-signal')} />}
            </span>
          ) : <Dot tone={w.urgent ? 'bad' : w.batch ? 'neutral' : 'warn'} className="mt-[7px]" />}
          <button onClick={() => setOpen(!open)} aria-expanded={open} className={cn('min-w-0 flex-1 text-left text-[13.5px] leading-[1.5] md:text-[13px]', LIFE.test(w.key) && 'private')}>
            {lead ? <><span className="font-semibold">{lead[1]}</span> {lead[2]}</> : w.text}
          </button>
          {tag && <Tag area={w.area} className="mt-0.5 hidden sm:inline-flex" />}
          {can.drop && (
            <Tip label={/^(pipe|hold|draft):/.test(w.key) ? 'Leave this PR alone' : tidy ? 'Keep them' : w.key.startsWith('ci:') ? 'Leave it' : 'Not needed'}>
              <button onClick={can.drop} aria-label="Not needed" className="-m-1 h-fit rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:order-last">
                <X className="size-3.5" />
              </button>
            </Tip>
          )}
        </div>
        {actions && (
          <div className={cn('flex flex-wrap gap-1.5 md:max-w-[48%] md:shrink-0 md:justify-end md:pl-0', lead ? 'pl-8' : 'pl-[18px]')}>
            {options.map((o, i) => (
              <Button key={o} size="xs" variant={i === w.recommend ? 'default' : 'secondary'} className="h-auto min-h-8 max-w-full py-1 text-left whitespace-normal md:min-h-6 md:py-0.5" onClick={() => can.answer?.(o)}>{o}</Button>
            ))}
            {!options.length && can.done && !w.batch && (w.kind === 'decide'
              ? !open && <Button size="xs" variant="secondary" onClick={() => setOpen(true)}>Answer</Button>
              : <Button size="xs" variant="secondary" onClick={can.done}><Check /> Done</Button>)}
            {can.again && <Button size="xs" onClick={can.again}>One more round</Button>}
            {can.clean && <Button size="xs" variant="secondary" onClick={can.clean}><Trash2 /> Move to Trash</Button>}
          </div>
        )}
      </div>
      {open && (
        <div className={cn('mt-2 space-y-2 text-[12.5px]', lead ? 'pl-8' : 'pl-[18px]', 'leading-[1.55] text-muted-foreground', LIFE.test(w.key) && 'private')}>
          {w.more && <div className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap"><Linkify text={w.more} /></div>}
          {w.url && (
            <a href={w.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[11.5px] hover:text-primary">
              <ExternalLink className="size-3" /> {shortUrl(w.url)}
            </a>
          )}
          {can.answer && (
            <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (own.trim()) can.answer?.(own.trim()); }}>
              <input value={own} onChange={(e) => setOwn(e.target.value)} placeholder="Or your own answer" aria-label="Your own answer"
                className="h-9 min-w-0 flex-1 rounded-md border bg-card px-2.5 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40 md:h-7 md:px-2 md:text-[12px]" />
              <Button size="xs" variant="secondary" type="submit" disabled={!own.trim()}>Send</Button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

// A PR GitHub shows red (it passed only on this Mac) says why in the open, and merges only on a second click, by the owner.
export function MergeItem({ w, refresh, locked = false }: { w: Waiting; refresh: () => void; locked?: boolean }) {
  const [busy, setBusy] = React.useState(false);
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  const me = useMe();
  const red = Boolean(w.redCi);
  const may = canAct(me, 'work') && !(locked && !isOwner(me)) && (!red || isOwner(me));
  const merge = async () => {
    if (red && !armed) return setArmed(true);
    setArmed(false);
    setBusy(true);
    await act(api.post('/api/prs/merge', { url: w.url, anyway: red }), 'Merged', refresh);
    setBusy(false);
  };
  return (
    <div className={cn('flex gap-3 px-4 py-2.5 hover:bg-accent/30 md:py-2', red ? 'items-start' : 'items-center')} title={red ? undefined : w.more}>
      {red ? <TriangleAlert className="mt-[3px] size-4 shrink-0 text-warn" aria-label="Red on GitHub" /> : <GitMerge className="size-4 shrink-0 text-ok" />}
      <div className="min-w-0 flex-1">
        <a href={w.url || undefined} target="_blank" rel="noreferrer" className="text-[13.5px] leading-[1.5] hover:underline md:text-[13px]">{w.text}</a>
        {red && w.more && <p className="mt-0.5 whitespace-pre-wrap text-[12px] leading-[1.5] text-muted-foreground">{w.more}</p>}
      </div>
      {may ? (
        <Button size="xs" variant={red && armed ? 'destructive' : 'secondary'} disabled={busy} onClick={merge}>
          {busy ? 'Merging…' : red ? (armed ? 'Click again: merge red' : 'Merge anyway') : 'Merge'}
        </Button>
      ) : locked || red ? <span className="text-[11px] text-muted-foreground">{me?.role === 'owner' ? '' : 'Owner merges'}</span> : null}
    </div>
  );
}

// Merging several takes a second click, since it cannot be undone.
export function MergeAll({ n, refresh }: { n: number; refresh: () => void }) {
  const [step, setStep] = React.useState<'idle' | 'armed' | 'busy'>('idle');
  React.useEffect(() => {
    if (step !== 'armed') return;
    const t = setTimeout(() => setStep('idle'), 4000);
    return () => clearTimeout(t);
  }, [step]);
  return (
    <Button size="xs" disabled={step === 'busy'} onClick={async () => {
      if (step === 'idle') return setStep('armed');
      setStep('busy');
      await act(api.post<{ merged: { url: string }[]; failed: { text: string; error: string }[] }>('/api/prs/merge-all'),
        (r) => `Merged ${r.merged.length}${r.failed.length ? `. Not merged: ${r.failed.map((f) => `${f.text} (${f.error})`).join('; ')}` : ''}`, refresh);
      setStep('idle');
    }}>
      <GitMerge /> {step === 'busy' ? 'Merging…' : step === 'armed' ? `Click again: merge ${n}` : `Merge all ${n}`}
    </Button>
  );
}

export const RANK = (w: Waiting) => (w.urgent ? 0 : w.kind === 'question' || w.kind === 'decide' ? 1 : w.kind === 'do' ? 2 : 3);
