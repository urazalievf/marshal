import * as React from 'react';
import { Check, CircleAlert, FileText, ImageIcon, Moon, Play, RotateCcw, ShieldQuestion, SquareTerminal, Sun, Upload, X } from 'lucide-react';
import { api, chiefState, starting, zone, type Chief, type Report, type State } from '@/lib/api';
import { chiefApi, fileName, isImage, splitAttached, type ChiefPlus, type Queued, type Step } from '@/lib/chief';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tip } from '@/components/ui/tooltip';
import { act, Dot, Linkify, PageHeader } from '@/components/common';
import { ChiefMarkdown, CopyButton } from '@/components/chief/markdown';
import { Steps } from '@/components/chief/steps';
import { Composer, useAttachments } from '@/components/chief/composer';

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: zone(), hour: 'numeric', minute: '2-digit' });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: zone(), weekday: 'long', month: 'short', day: 'numeric' });

// A message sent from this page, shown at once and dropped when the queue or the conversation has it.
type Pending = { key: string; text: string; at: string; id?: string; state: 'sending' | 'sent' | 'failed' };
type Item =
  | { type: 'you'; at: string; m: Step }
  | { type: 'chief'; at: string; m: Step }
  | { type: 'steps'; at: string; list: Step[] }
  | { type: 'report'; at: string; r: Report }
  | { type: 'queued'; at: string; q: Queued }
  | { type: 'pending'; at: string; p: Pending };

function timeline(chief: ChiefPlus | null, pending: Pending[]): Item[] {
  const items: Item[] = [];
  for (const m of chief?.messages || []) {
    const at = m.at || '';
    const last = items[items.length - 1];
    if (m.role === 'activity') {
      if (last?.type === 'steps') last.list.push(m);
      else items.push({ type: 'steps', at, list: [m] });
    } else items.push({ type: m.role === 'you' ? 'you' : 'chief', at, m });
  }
  for (const r of chief?.reports || []) items.push({ type: 'report', at: r.at, r });
  items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  for (const q of chief?.queue || []) items.push({ type: 'queued', at: q.at || '', q });
  for (const p of pending) items.push({ type: 'pending', at: p.at, p });
  return items;
}

function Files({ paths }: { paths: string[] }) {
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {paths.map((p) => (
        <span key={p} title={p} className="inline-flex h-7 max-w-[240px] items-center gap-1.5 rounded-md border bg-card px-2 text-[11.5px] text-muted-foreground">
          {isImage(p) ? <ImageIcon className="size-3.5 shrink-0" /> : <FileText className="size-3.5 shrink-0" />}
          <span className="truncate">{fileName(p)}</span>
        </span>
      ))}
    </div>
  );
}

// His words: on the right, in a soft bubble, with the files he attached under them.
function Mine({ text, foot, tone, action }: { text: string; foot: React.ReactNode; tone?: 'queued' | 'failed'; action?: React.ReactNode }) {
  const { body, files } = splitAttached(text);
  return (
    <div className="group flex flex-col items-end gap-1.5 pl-10">
      {body && (
        <div className={cn('max-w-full rounded-2xl rounded-br-md bg-primary/10 px-3.5 py-2 text-[13.5px] leading-[1.55] whitespace-pre-wrap break-words text-foreground dark:bg-primary/14',
          tone === 'queued' && 'border border-dashed border-primary/30 bg-transparent dark:bg-transparent', tone === 'failed' && 'bg-destructive/12')}>
          {body}
        </div>
      )}
      {files.length > 0 && <Files paths={files} />}
      <div className="flex items-center gap-2 pr-1 text-[11px] text-muted-foreground">{foot}{action}</div>
    </div>
  );
}

// The chief's reply: plain text on the page, the way the editor panel shows it, with a copy button on hover.
function ChiefSays({ m }: { m: Step }) {
  return (
    <div className="group relative">
      <ChiefMarkdown text={m.text} />
      <div className="mt-1 flex h-5 items-center gap-2 text-[11px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100">
        {m.at && <span>{clock(m.at)}</span>}
        <CopyButton text={m.text} className="-ml-1" />
      </div>
    </div>
  );
}

function ReportCard({ r, state, refresh }: { r: Report; state: State; refresh: () => void }) {
  const morning = r.kind === 'morning';
  const proposed = morning ? state.plan?.tasks.filter((t) => t.status === 'proposed').length ?? 0 : 0;
  return (
    <div className="overflow-hidden surface">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3.5 py-2 text-xs">
        {morning ? <Sun className="size-3.5 text-warn" /> : <Moon className="size-3.5 text-primary" />}
        <span className="font-medium">{morning ? 'Morning plan' : 'Evening report'}</span>
        <span className="text-muted-foreground">{r.when}</span>
      </div>
      <div className="px-3.5 py-3 text-[13px] leading-[1.6] whitespace-pre-wrap"><Linkify text={r.text} /></div>
      {morning && proposed > 0 && (
        <div className="flex gap-2 border-t px-3.5 py-2.5">
          <Button size="sm" onClick={() => act(api.post('/api/plan/approve', { nums: 'all' }), `Approved ${proposed} task(s)`, refresh)}>
            <Check /> Approve all {proposed}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => navigate('/work')}>Review the plan</Button>
        </div>
      )}
    </div>
  );
}

function Hero({ onPick, project }: { onPick: (t: string) => void; project?: string }) {
  const ideas = ['What needs me today?', project ? `Where is ${project} at?` : 'What did the agents finish today?', 'What is due this week?', 'Plan again'];
  return (
    <div className="mx-auto flex max-w-md flex-col items-center pt-[12%] text-center">
      <div className="mb-4 grid size-11 place-items-center rounded-2xl bg-ink text-[16px] font-semibold text-ink-fg shadow-[var(--shadow-card)]">C</div>
      <h2 className="text-lg font-semibold tracking-tight">Your chief</h2>
      <p className="mt-1.5 text-[13px] text-muted-foreground">Ask in a few words. Type / for skills, drop in files or screenshots. The same conversation is in the Claude app (Marshal).</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {ideas.map((t) => (
          <button key={t} onClick={() => onPick(t)} className="rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

// Restarting ends the chief's current conversation, so it takes a second click within a few seconds.
function RestartButton({ refresh }: { refresh: () => void }) {
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button size="sm" variant={armed ? 'default' : 'secondary'} onClick={() => {
      if (!armed) return setArmed(true);
      setArmed(false);
      act(api.post<{ result: string }>('/api/chief/restart'), (r) => `Chief ${r.result}`, refresh);
    }}>
      <RotateCcw /> {armed ? 'Click again to restart' : 'Restart the chief'}
    </Button>
  );
}

function Banner({ chief, refresh }: { chief: ChiefPlus | null; refresh: () => void }) {
  const s = chief?.status;
  if (!s || s.listening || s.state === 'dialog' || (s.up && starting(s))) return null;
  return (
    <div className="mb-3 flex items-center gap-3 rounded-xl border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-[13px]">
      <CircleAlert className="size-4 shrink-0 text-warn" />
      <div className="flex-1">
        {s.up ? 'The chief is stuck on a screen Marshal does not know.' : 'The chief is not running. It starts by itself within 5 minutes.'}
        {s.queued ? <span className="text-muted-foreground"> {s.queued} waiting.</span> : null}
      </div>
      {s.up ? <RestartButton refresh={refresh} /> : (
        <Button size="sm" onClick={() => act(api.post<{ result: string }>('/api/chief/start'), (r) => `Chief ${r.result}`, refresh)}>
          <Play /> Start now
        </Button>
      )}
    </div>
  );
}

// The chief waits for an OK: the same question it shows in Terminal and on the phone. Whichever answers first counts.
function PermissionCards({ chief, refresh }: { chief: ChiefPlus | null; refresh: () => void }) {
  return (
    <>
      {(chief?.permissions || []).map((p) => (
        <div key={p.request_id} className="mb-3 overflow-hidden rounded-xl border border-primary/35 bg-card shadow-[var(--shadow-card)]">
          <div className="flex items-center gap-2 border-b bg-primary/8 px-3.5 py-2 text-[13px]">
            <ShieldQuestion className="size-4 text-primary" />
            <span className="font-medium">Allow <span className="font-mono text-[12.5px]">{p.tool_name}</span>?</span>
            <span className="ml-auto text-[11px] text-muted-foreground">The chief is waiting</span>
          </div>
          <div className="px-3.5 py-2.5">
            {p.description && <div className="text-[13px]">{p.description}</div>}
            {p.input_preview && <pre className="scrollbar-thin mt-2 max-h-36 overflow-auto rounded-lg border bg-raised px-3 py-2 font-mono text-[11.5px] leading-[1.5] whitespace-pre-wrap">{p.input_preview}</pre>}
            <div className="mt-2.5 flex items-center gap-2">
              <Button size="sm" onClick={() => act(api.post('/api/chief/permission', { id: p.request_id, behavior: 'allow' }), 'Allowed', refresh)}>Allow</Button>
              <Button size="sm" variant="secondary" onClick={() => act(api.post('/api/chief/permission', { id: p.request_id, behavior: 'deny' }), 'Denied', refresh)}>Deny</Button>
              <span className="ml-auto hidden text-[11px] text-muted-foreground sm:inline">Or answer on your phone or in Terminal</span>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

const elapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
};

// "Working… 1m 12s" while the chief is at it, timed from his last message, with Stop beside it.
function Working({ since, onStop, canStop }: { since: number; onStop: () => void; canStop: boolean }) {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex items-center gap-2.5 text-[12.5px]">
      <span className="relative grid size-4 place-items-center">
        <span className="absolute size-3 animate-ping rounded-full bg-signal/40" />
        <span className="size-2 rounded-full bg-signal" />
      </span>
      <span className="font-medium text-foreground/85">Working…</span>
      <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">{elapsed(Date.now() - since)}</span>
      {canStop && (
        <button type="button" onClick={onStop} className="rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-accent hover:text-foreground">
          Stop <kbd className="ml-0.5 font-sans text-[10px] opacity-70">esc</kbd>
        </button>
      )}
    </div>
  );
}

export function ChiefPage({ state, chief: data, refresh }: { state: State; chief: Chief | null; refresh: () => void }) {
  const chief = data as unknown as ChiefPlus | null;
  const [draft, setDraft] = React.useState('');
  const [pending, setPending] = React.useState<Pending[]>([]);
  const files = useAttachments();
  const [drag, setDrag] = React.useState(0);
  const scroller = React.useRef<HTMLDivElement>(null);
  const nearBottom = React.useRef(true);
  const [since, setSince] = React.useState<number | null>(null);

  // A sent message leaves "pending" once the queue or the conversation shows it, or after 10 minutes without.
  React.useEffect(() => {
    if (!chief) return;
    setPending((list) => list.filter((p) => {
      if (p.state === 'failed' || p.state === 'sending') return true;
      if (Date.now() - new Date(p.at).getTime() > 10 * 60_000) return false;
      if (p.id && chief.queue?.some((q) => q.id === p.id)) return false;
      return !chief.messages.some((m) => m.role === 'you' && m.text === p.text && (m.at || '') >= p.at.slice(0, 16));
    }));
  }, [chief]);

  const items = timeline(chief, pending);
  React.useEffect(() => {
    const el = scroller.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [items.length, chief?.messages.at(-1)?.text, chief?.messages.at(-1)?.tool?.status, since === null]);

  const send = async () => {
    const text = draft.trim();
    const ready = files.ready;
    if (!text && !ready.length) return;
    const p: Pending = { key: `${Date.now()}`, text: [text, ...ready.map((f) => `Attached: ${f.path}`)].join('\n'), at: new Date().toISOString(), state: 'sending' };
    setPending((l) => [...l, p]);
    setDraft('');
    files.clear();
    nearBottom.current = true;
    try {
      const r = await chiefApi.send(text, ready.map((f) => f.path!));
      setPending((l) => l.map((x) => (x.key === p.key ? { ...x, state: 'sent', id: r.id, text: r.text } : x)));
      refresh();
    } catch (e) {
      setPending((l) => l.map((x) => (x.key === p.key ? { ...x, state: 'failed' } : x)));
      setDraft(text);
      act(Promise.reject(e));
    }
  };
  const stop = React.useCallback(() => { act(chiefApi.stop(), (r) => (r.stopped ? 'Stopped' : r.reason || 'Nothing to stop'), refresh); }, [refresh]);

  const s = chief?.status;
  const busy = s?.state === 'busy';
  const msgs = chief?.messages || [];
  const last = (role: Step['role']) => { for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === role) return msgs[i]; return undefined; };
  const lastMine = last('you');
  const lastChief = last('chief');
  const waitingForReply = Boolean(lastMine?.at && (!lastChief?.at || lastMine.at > lastChief.at) && Date.now() - new Date(lastMine.at).getTime() < 15 * 60_000);
  const working = Boolean(s?.listening && (busy || pending.some((p) => p.state === 'sending') || waitingForReply));
  // Timed from his last message when the chief is answering it, else from when the page first saw it working.
  const start = waitingForReply && lastMine?.at ? new Date(lastMine.at).getTime() : null;
  React.useEffect(() => {
    setSince((was) => (!working ? null : start ?? was ?? Date.now()));
  }, [working, start]);

  // ⌘↑ brings back what he sent, newest last.
  const history = React.useMemo(() => msgs.filter((m) => m.role === 'you' && m.via === 'console').map((m) => splitAttached(m.text).body).filter(Boolean).slice(-30),
    [msgs]);

  // Escape anywhere on the page stops a working chief, as in the editor panel; not while a menu or the "/" list wants it.
  React.useEffect(() => {
    if (!busy) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLTextAreaElement && t.value.startsWith('/')) return;
      if (document.querySelector('[role="menu"],[role="dialog"]')) return;
      stop();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [busy, stop]);

  let lastDay = '';
  return (
    <>
      <PageHeader title="Chief" sub="Talk here or in the Claude app (session Marshal)">
        {s && (
          <Badge tone={chiefState(s).tone}>
            <Dot tone={chiefState(s).tone} className="size-1.5" />
            {chiefState(s).label}
          </Badge>
        )}
        <Tip label="Open the chief's session in Terminal">
          <Button size="sm" variant="ghost" onClick={() => act(api.post('/api/chief/open'), 'Opened in Terminal')}><SquareTerminal /> Terminal</Button>
        </Tip>
      </PageHeader>
      <div className="relative flex min-h-0 flex-1"
        onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag((n) => n + 1); } }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
        onDragLeave={() => setDrag((n) => Math.max(0, n - 1))}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); files.add(e.dataTransfer.files); } setDrag(0); }}>
        {drag > 0 && (
          <div className="pointer-events-none absolute inset-3 z-40 grid place-items-center rounded-2xl border-2 border-dashed border-primary/50 bg-background/80 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-2 text-[13px] text-muted-foreground">
              <Upload className="size-6 text-primary" />
              Drop files for the chief: up to 10, 20 MB each
            </div>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={scroller} className="scrollbar-thin flex-1 overflow-y-auto"
            onScroll={(e) => { const el = e.currentTarget; nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120; }}>
            <div className="mx-auto max-w-[760px] space-y-4 px-4 py-5 md:px-6 md:py-6">
              {items.length === 0 && <Hero onPick={setDraft} project={state.projects.find((p) => p.active && p.kind === 'code')?.name} />}
              {items.map((it, i) => {
                const day = it.at && it.type !== 'queued' && it.type !== 'pending' ? dayOf(it.at) : '';
                const sep = day && day !== lastDay ? (lastDay = day, day) : null;
                return (
                  <React.Fragment key={it.type === 'queued' ? `q-${it.q.id}` : it.type === 'pending' ? `p-${it.p.key}` : `${it.type}-${i}`}>
                    {sep && (
                      <div className="flex items-center gap-3 pt-2 text-[11px] text-muted-foreground">
                        <div className="h-px flex-1 bg-border" />{sep}<div className="h-px flex-1 bg-border" />
                      </div>
                    )}
                    {it.type === 'you' && <Mine text={it.m.text} foot={`${it.m.at ? clock(it.m.at) : ''}${it.m.via === 'console' ? '' : ' · Claude app or Terminal'}`} />}
                    {it.type === 'chief' && <ChiefSays m={it.m} />}
                    {it.type === 'steps' && <Steps list={it.list} />}
                    {it.type === 'report' && <ReportCard r={it.r} state={state} refresh={refresh} />}
                    {it.type === 'queued' && (
                      <Mine text={it.q.text} tone="queued" foot={s?.listening ? 'Queued · goes in when the chief is free' : 'Queued · goes in once the chief is running'}
                        action={(
                          <button type="button" onClick={() => act(chiefApi.unqueue(it.q.id), 'Taken back', refresh)}
                            className="inline-flex items-center gap-0.5 rounded px-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                            <X className="size-3" /> Cancel
                          </button>
                        )} />
                    )}
                    {it.type === 'pending' && (
                      <Mine text={it.p.text} tone={it.p.state === 'failed' ? 'failed' : undefined}
                        foot={it.p.state === 'failed' ? 'Not sent' : it.p.state === 'sending' ? 'Sending…' : 'Sent'} />
                    )}
                  </React.Fragment>
                );
              })}
              {working && since !== null && <Working since={since} onStop={stop} canStop={busy} />}
            </div>
          </div>
          <div className="mx-auto w-full max-w-[760px] px-3 pb-3 md:px-6 md:pb-5">
            <Banner chief={chief} refresh={refresh} />
            <PermissionCards chief={chief} refresh={refresh} />
            <Composer value={draft} setValue={setDraft} onSend={send} onStop={stop} working={busy} files={files}
              mode={chief?.mode} refresh={refresh} history={history} />
          </div>
        </div>
      </div>
    </>
  );
}
