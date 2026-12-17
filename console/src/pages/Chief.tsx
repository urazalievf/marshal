import * as React from 'react';
import { ArrowUp, Check, Moon, Play, RotateCcw, ShieldQuestion, Sun, SquareTerminal, CircleAlert } from 'lucide-react';
import { api, chiefState, starting, zone, type Chief, type ChiefMessage, type Report, type State } from '@/lib/api';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tip } from '@/components/ui/tooltip';
import { act, Dot, Linkify, Markdown, PageHeader } from '@/components/common';

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: zone(), hour: 'numeric', minute: '2-digit' });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: zone(), weekday: 'long', month: 'short', day: 'numeric' });

type Pending = { key: string; text: string; at: string; state: 'sending' | 'queued' | 'failed' };
type Item =
  | { type: 'msg'; at: string; m: ChiefMessage }
  | { type: 'activity'; at: string; list: ChiefMessage[] }
  | { type: 'report'; at: string; r: Report }
  | { type: 'pending'; at: string; p: Pending };

function timeline(chief: Chief | null, pending: Pending[]): Item[] {
  const items: Item[] = [];
  for (const m of chief?.messages || []) {
    const at = m.at || '';
    const last = items[items.length - 1];
    if (m.role === 'activity') {
      if (last?.type === 'activity') last.list.push(m);
      else items.push({ type: 'activity', at, list: [m] });
    } else items.push({ type: 'msg', at, m });
  }
  for (const r of chief?.reports || []) items.push({ type: 'report', at: r.at, r });
  items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  for (const p of pending) items.push({ type: 'pending', at: p.at, p });
  return items;
}

function Mine({ text, at, via, state }: { text: string; at: string | null; via?: string; state?: Pending['state'] }) {
  return (
    <div className="flex flex-col items-end">
      <div className={cn('max-w-[78%] rounded-2xl rounded-br-md bg-primary/14 px-3.5 py-2 whitespace-pre-wrap text-foreground',
        state === 'failed' && 'bg-destructive/15')}>
        {text}
      </div>
      <div className="mt-1 pr-1 text-[11px] text-muted-foreground">
        {state === 'sending' ? (at && Date.now() - new Date(at).getTime() > 120_000 ? 'Sent · the chief reads it after its current step' : 'Sending…')
          : state === 'queued' ? 'Queued until the chief is free' : state === 'failed' ? 'Not sent' :
          `${at ? clock(at) : ''}${via === 'console' ? '' : ' · Claude app or Terminal'}`}
      </div>
    </div>
  );
}

function ChiefSays({ m }: { m: ChiefMessage }) {
  return (
    <div className="flex gap-3">
      <div className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md bg-foreground text-[11px] font-semibold text-background">C</div>
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-baseline gap-2">
          <span className="text-[13px] font-semibold">Chief</span>
          {m.at && <span className="text-[11px] text-muted-foreground">{clock(m.at)}</span>}
        </div>
        <Markdown text={m.text} />
      </div>
    </div>
  );
}

function Activity({ list }: { list: ChiefMessage[] }) {
  const [open, setOpen] = React.useState(false);
  const shown = open ? list : list.slice(-3);
  return (
    <div className="ml-9 space-y-0.5 border-l pl-3">
      {list.length > 3 && !open && (
        <button onClick={() => setOpen(true)} className="text-[11px] text-muted-foreground hover:text-foreground">
          {list.length - 3} earlier step(s)
        </button>
      )}
      {shown.map((a) => (
        <div key={a.id} className="flex items-center gap-1.5 truncate text-[12px] text-muted-foreground">
          <SquareTerminal className="size-3 shrink-0 opacity-70" />
          <span className="truncate">{a.text}</span>
        </div>
      ))}
    </div>
  );
}

function ReportCard({ r, state, refresh }: { r: Report; state: State; refresh: () => void }) {
  const morning = r.kind === 'morning';
  const proposed = morning ? state.plan?.tasks.filter((t) => t.status === 'proposed').length ?? 0 : 0;
  return (
    <div className="ml-9 overflow-hidden rounded-lg border bg-card">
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
    <div className="mx-auto flex max-w-md flex-col items-center pt-[14%] text-center">
      <div className="mb-4 grid size-10 place-items-center rounded-xl bg-foreground text-[15px] font-semibold text-background">C</div>
      <h2 className="text-lg font-semibold tracking-tight">Your chief</h2>
      <p className="mt-1.5 text-muted-foreground">Say what you want in a few words. Same conversation on your phone, in the Claude app (Marshal).</p>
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

function Banner({ chief, refresh }: { chief: Chief | null; refresh: () => void }) {
  const s = chief?.status;
  if (!s || s.listening || s.state === 'dialog' || (s.up && starting(s))) return null;
  return (
    <div className="mb-3 flex items-center gap-3 rounded-lg border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-[13px]">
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

function PermissionCards({ chief, refresh }: { chief: Chief | null; refresh: () => void }) {
  return (
    <>
      {(chief?.permissions || []).map((p) => (
        <div key={p.request_id} className="mb-3 rounded-lg border border-primary/30 bg-primary/8 px-3.5 py-3">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            <ShieldQuestion className="size-4 text-primary" /> The chief asks to use {p.tool_name}
          </div>
          {p.description && <div className="mt-1 text-[13px]">{p.description}</div>}
          {p.input_preview && <pre className="mt-2 max-h-32 overflow-auto rounded-md bg-muted px-2.5 py-2 font-mono text-[11.5px] whitespace-pre-wrap">{p.input_preview}</pre>}
          <div className="mt-2.5 flex gap-2">
            <Button size="sm" onClick={() => act(api.post('/api/chief/permission', { id: p.request_id, behavior: 'allow' }), 'Allowed', refresh)}>Allow</Button>
            <Button size="sm" variant="secondary" onClick={() => act(api.post('/api/chief/permission', { id: p.request_id, behavior: 'deny' }), 'Denied', refresh)}>Deny</Button>
          </div>
        </div>
      ))}
    </>
  );
}

function Composer({ value, setValue, onSend, disabled }: {
  value: string; setValue: (v: string) => void; onSend: () => void; disabled: boolean;
}) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);
  React.useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="rounded-xl border bg-card shadow-sm focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/25">
      <textarea
        ref={ref}
        rows={1}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder="Message the chief…  e.g. cv: fix the login colour"
        className="block max-h-[200px] w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[13.5px] outline-none placeholder:text-muted-foreground"
      />
      <div className="flex items-center justify-between px-2.5 pb-2">
        <span className="pl-1 text-[11px] text-muted-foreground">Enter to send · Shift+Enter for a new line</span>
        <Button size="icon-sm" className="rounded-lg" disabled={disabled || !value.trim()} onClick={onSend} aria-label="Send">
          <ArrowUp className="size-4" />
        </Button>
      </div>
    </div>
  );
}

export function ChiefPage({ state, chief, refresh }: { state: State; chief: Chief | null; refresh: () => void }) {
  const [draft, setDraft] = React.useState('');
  const [pending, setPending] = React.useState<Pending[]>([]);
  const scroller = React.useRef<HTMLDivElement>(null);
  const nearBottom = React.useRef(true);

  // A sent message disappears from "pending" once the transcript shows it.
  React.useEffect(() => {
    if (!chief) return;
    // One that never shows up (sent just before a restart) is dropped after 10 minutes instead of sitting there for good.
    setPending((list) => list.filter((p) => !(p.state === 'sending' && Date.now() - new Date(p.at).getTime() > 10 * 60_000)
      && !chief.messages.some((m) => m.role === 'you' && m.text === p.text && (m.at || '') >= p.at.slice(0, 16))));
  }, [chief]);

  const items = timeline(chief, pending);
  React.useEffect(() => {
    const el = scroller.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [items.length, chief?.messages.at(-1)?.text]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    const p: Pending = { key: `${Date.now()}`, text, at: new Date().toISOString(), state: 'sending' };
    setPending((l) => [...l, p]);
    setDraft('');
    nearBottom.current = true;
    try {
      const r = await api.post<{ delivered: boolean }>('/api/chief/send', { text });
      setPending((l) => l.map((x) => (x.key === p.key ? { ...x, state: r.delivered ? 'sending' : 'queued' } : x)));
      refresh();
    } catch (e) {
      setPending((l) => l.map((x) => (x.key === p.key ? { ...x, state: 'failed' } : x)));
      setDraft(text);
      act(Promise.reject(e));
    }
  };

  const s = chief?.status;
  const last = chief?.messages.at(-1);
  const working = Boolean(s?.listening && (pending.some((p) => p.state === 'sending') ||
    (last && last.role !== 'chief' && last.at && Date.now() - new Date(last.at).getTime() < 15 * 60_000)));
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
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={scroller} className="scrollbar-thin flex-1 overflow-y-auto"
            onScroll={(e) => { const el = e.currentTarget; nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120; }}>
            <div className="mx-auto max-w-[740px] space-y-5 px-4 py-5 md:px-6 md:py-6">
              {items.length === 0 && <Hero onPick={setDraft} project={state.projects.find((p) => p.active && p.kind === 'code')?.name} />}
              {items.map((it, i) => {
                const day = it.at ? dayOf(it.at) : '';
                const sep = day && day !== lastDay ? (lastDay = day, day) : null;
                return (
                  <React.Fragment key={`${it.type}-${i}`}>
                    {sep && (
                      <div className="flex items-center gap-3 pt-2 text-[11px] text-muted-foreground">
                        <div className="h-px flex-1 bg-border" />{sep}<div className="h-px flex-1 bg-border" />
                      </div>
                    )}
                    {it.type === 'msg' && (it.m.role === 'you' ? <Mine text={it.m.text} at={it.m.at} via={it.m.via} /> : <ChiefSays m={it.m} />)}
                    {it.type === 'activity' && <Activity list={it.list} />}
                    {it.type === 'report' && <ReportCard r={it.r} state={state} refresh={refresh} />}
                    {it.type === 'pending' && <Mine text={it.p.text} at={it.p.at} state={it.p.state} />}
                  </React.Fragment>
                );
              })}
              {working && (
                <div className="ml-9 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <span className="flex gap-0.5">
                    {[0, 1, 2].map((d) => <span key={d} className="size-1 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${d * 120}ms` }} />)}
                  </span>
                  Chief is working
                </div>
              )}
            </div>
          </div>
          <div className="mx-auto w-full max-w-[740px] px-3 pb-3 md:px-6 md:pb-5">
            <Banner chief={chief} refresh={refresh} />
            <PermissionCards chief={chief} refresh={refresh} />
            <Composer value={draft} setValue={setDraft} onSend={send} disabled={false} />
          </div>
        </div>
      </div>
    </>
  );
}
