import * as React from 'react';
import {
  AlarmClock, Briefcase, CalendarDays, Check, ClipboardCheck, History as HistoryIcon, CircleHelp, Clock, Dumbbell, ListChecks, ListTodo, Mail, PenLine, Play, Plus, Receipt, Reply, ShieldAlert,
  Trash2, Undo2, Wallet, X,
} from 'lucide-react';
import {
  api, usePoll, type AgendaEvent, type AppleReminder, type Deadline, type Life, type LifeItem, type LifeReport, type LogRow, type Question, type State,
} from '@/lib/api';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, Textarea } from '@/components/ui/textarea';
import { Select } from '@/components/ui/field';
import { Modal, Sheet, SheetContent } from '@/components/ui/sheet';
import { Tip } from '@/components/ui/tooltip';
import { act, AREA_LABEL, AREA_ORDER, AreaFilter, Empty, Markdown, PageHeader, Section, Tag, type Tone } from '@/components/common';
import { canAct, canSee, isOwner, useMe } from '@/lib/me';
import { PageTabs, TabPages, useTab, type TabDef } from '@/components/tabs';
import { ChartCard, Lines, ScoreStrip, StackedBars, type Series } from '@/components/charts';
import { dayLabel as shortDay, useInsights, type DayRow } from '@/lib/insights';

const DAY = 86_400_000;
const noon = (ymd: string) => new Date(`${ymd}T12:00:00`);
const addDays = (ymd: string, n: number) => {
  const d = new Date(noon(ymd).getTime() + n * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayLabel = (ymd: string) => noon(ymd).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const stamp = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function dueLabel(due: string | null, today: string): { text: string; tone: Tone } | null {
  if (!due) return null;
  const n = Math.round((noon(due).getTime() - noon(today).getTime()) / DAY);
  if (n < 0) return { text: `${-n} day${n === -1 ? '' : 's'} late`, tone: 'bad' };
  if (n === 0) return { text: 'Today', tone: 'warn' };
  if (n === 1) return { text: 'Tomorrow', tone: 'warn' };
  return { text: n < 7 ? `${dayLabel(due)} (${n} days)` : dayLabel(due), tone: 'neutral' };
}

// Dollar amounts get their own span so Settings > Display can hide them.
export function Amounts({ text }: { text: string }) {
  const parts = text.split(/(\$\d[\d,]*(?:\.\d+)?)/g);
  return <>{parts.map((p, i) => (/^\$\d/.test(p) ? <span key={i} className="amount">{p}</span> : <React.Fragment key={i}>{p}</React.Fragment>))}</>;
}
const money = (n: number) => `$${n.toLocaleString('en-US', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const KIND = {
  bill: { icon: Receipt, label: 'Bill' }, deadline: { icon: AlarmClock, label: 'Deadline' }, appointment: { icon: CalendarDays, label: 'Appointment' },
  reply: { icon: Reply, label: 'Reply' }, todo: { icon: ListTodo, label: 'To do' },
} as const;
const SOURCE: Record<string, { label: string; icon: typeof Mail }> = {
  mail: { label: 'Mail', icon: Mail }, money: { label: 'Money', icon: Wallet }, career: { label: 'Career', icon: Briefcase },
  deadlines: { label: 'Deadlines', icon: AlarmClock },
};
const isPrivate = (i: LifeItem) => i.source !== 'deadlines';

// ---------- questions ----------

function QuestionCard({ q, refresh }: { q: Question; refresh: () => void }) {
  const [other, setOther] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const answer = async (a: string) => {
    setBusy(true);
    await act(api.post('/api/life/question', { id: q.id, answer: a }), 'Decided. The chief has it.', refresh);
    setBusy(false);
  };
  return (
    <div className="surface p-4">
      <div className="flex items-start gap-2.5">
        <CircleHelp className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="private text-[13.5px] font-medium">{q.question}</span>
            <Tag area={q.tag} />
          </div>
          {q.why && <p className="private mt-1 text-[12.5px] leading-[1.55] text-muted-foreground"><Amounts text={q.why} /></p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {q.options.map((o, i) => (
              <Button key={o} size="sm" disabled={busy} variant={i === q.recommend ? 'default' : 'secondary'} onClick={() => answer(o)} className="private h-auto min-h-7 max-w-full py-1 whitespace-normal text-left">
                {o}{i === q.recommend && <span className="ml-1 rounded bg-white/20 px-1 text-[10px] font-normal">Recommended</span>}
              </Button>
            ))}
            {other === null && <Button size="sm" variant="ghost" onClick={() => setOther('')}>Something else</Button>}
          </div>
          {other !== null && (
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (other.trim()) answer(other); }}>
              <Input autoFocus value={other} onChange={(e) => setOther(e.target.value)} placeholder="Your answer" />
              <Button size="default" disabled={busy || !other.trim()}>Decide</Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- today ----------

function Agenda({ events, today }: { events: AgendaEvent[]; today: string }) {
  const days = [today, addDays(today, 1)];
  const from = (d: string) => new Date(`${d}T00:00:00`).getTime();
  // Every day an event covers, so a trip or a night shift shows on its second day too.
  const on = (e: AgendaEvent, d: string) => {
    const [a, b] = [new Date(e.start).getTime(), new Date(e.end).getTime()];
    return a < from(addDays(d, 1)) && (b > from(d) || a >= from(d));
  };
  const when = (e: AgendaEvent, d: string) => (e.allDay ? 'All day' : new Date(e.start).getTime() >= from(d) ? time(e.start)
    : new Date(e.end).getTime() < from(addDays(d, 1)) ? `to ${time(e.end)}` : 'All day');
  return (
    <div className="surface">
      {days.map((d, n) => {
        const list = events.filter((e) => on(e, d));
        return (
          <div key={d} className={cn(n > 0 && 'border-t')}>
            <div className="flex items-center justify-between px-4 pt-3 pb-1 text-[11px] font-medium text-muted-foreground">
              <span>{n === 0 ? 'Today' : 'Tomorrow'} · {dayLabel(d)}</span><span>{list.length || ''}</span>
            </div>
            <div className="px-4 pb-3">
              {list.length === 0 && <div className="py-1 text-xs text-muted-foreground">Nothing on the calendar.</div>}
              {list.map((e) => (
                <div key={e.id + e.start} className="flex items-baseline gap-3 py-1">
                  <span className="w-[76px] shrink-0 text-xs text-muted-foreground tabular-nums">{when(e, d)}</span>
                  <span className="private min-w-0 flex-1 truncate">{e.title}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{e.calendar}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const TOUCH = { orders: 'Morning orders', lunch: 'Lunch check', mirror: 'Evening mirror' } as const;

const MOOD: Series[] = [{ key: 'mood', label: 'Mood', color: 'var(--series-1)' }, { key: 'energy', label: 'Energy', color: 'var(--series-2)' }];
const SLEEP: Series[] = [{ key: 'sleep', label: 'Sleep', color: 'var(--series-1)' }];

// His evenings over 30 days: the five habits as squares, mood and energy (1 to 5), and hours of sleep.
function Evenings({ rows }: { rows: DayRow[] }) {
  const logged = rows.filter((r) => ['w', 'd', 't', 'm', 's', 'mood', 'energy', 'sleep'].some((k) => r[k] != null));
  const empty = logged.length ? null : 'Nothing logged yet. Answer the evening mirror and this fills in.';
  const table = (keys: string[], labels: string[]) => ({ columns: ['Day', ...labels], rows: logged.map((r) => [shortDay(r.day), ...keys.map((k) => r[k])]) });
  return (
    <Section title="Your evenings, last 30 days">
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard className="private lg:col-span-2" title="The five" sub="A filled square is a yes; an outlined one, a day not logged."
          table={table(BITS.map((b) => b.k), BITS.map((b) => b.tip))} empty={empty}>
          <ScoreStrip rows={rows} habits={BITS} />
        </ChartCard>
        <ChartCard className="private" title="Mood and energy" sub="1 to 5" series={MOOD} table={table(['mood', 'energy'], ['Mood', 'Energy'])}
          empty={logged.some((r) => r.mood != null || r.energy != null) ? null : empty || 'No mood or energy logged yet.'}>
          <Lines rows={rows} series={MOOD} yMin={0} yMax={5} integer />
        </ChartCard>
        <ChartCard className="private" title="Sleep" sub="Hours a night" table={table(['sleep'], ['Hours'])}
          empty={logged.some((r) => r.sleep != null) ? null : empty || 'No sleep logged yet.'}>
          <StackedBars rows={rows} series={SLEEP} unit="hours" />
        </ChartCard>
      </div>
    </Section>
  );
}
const BITS: { k: 'w' | 'd' | 't' | 'm' | 's'; label: string; tip: string }[] = [
  { k: 'w', label: 'W', tip: 'Woke on time' }, { k: 'd', label: 'D', tip: 'Deep block done' }, { k: 't', label: 'T', tip: 'Top 3 done' },
  { k: 'm', label: 'M', tip: 'Moved: training, sport or a walk' }, { k: 's', label: 'S', tip: 'Screens off and lights out on time' },
];

function LogForm({ open, onClose, last, today, refresh }: { open: boolean; onClose: () => void; last?: LogRow; today: string; refresh: () => void }) {
  const mine = last?.day === today ? last : undefined;
  const [f, setF] = React.useState<Record<string, string | number | undefined>>({});
  React.useEffect(() => { if (open) setF({ ...(mine || {}) }); }, [open]);
  const set = (k: string, v: string | number | undefined) => setF((x) => ({ ...x, [k]: v }));
  const scale = (k: string, label: string) => (
    <div>
      <div className="mb-1 text-xs text-muted-foreground">{label}</div>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" onClick={() => set(k, f[k] === n ? undefined : n)}
            className={cn('size-8 rounded-md border text-[13px] tabular-nums', f[k] === n ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-accent')}>{n}</button>
        ))}
      </div>
    </div>
  );
  const line = (k: string, label: string, ph: string) => (
    <label className="block">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      <Input value={String(f[k] ?? '')} onChange={(e) => set(k, e.target.value)} placeholder={ph} />
    </label>
  );
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title={`Evening check · ${dayLabel(today)}`}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const r = await act(api.post('/api/life/log', { ...f, day: today }), 'Logged', refresh);
        if (r) onClose();
      }}>
        <div className="flex gap-2">
          {BITS.map((b) => (
            <Tip key={b.k} label={b.tip}>
              <button type="button" onClick={() => set(b.k, f[b.k] === 1 ? 0 : 1)}
                className={cn('flex h-12 flex-1 flex-col items-center justify-center rounded-md border text-[13px] font-semibold',
                  f[b.k] === 1 ? 'border-ok/40 bg-ok/15 text-ok' : f[b.k] === 0 ? 'border-destructive/30 bg-destructive/10 text-destructive' : 'bg-card text-muted-foreground hover:bg-accent')}>
                {b.label}<span className="text-[10px] font-normal">{f[b.k] === 1 ? 'yes' : f[b.k] === 0 ? 'no' : 'tap'}</span>
              </button>
            </Tip>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-5">
          {scale('mood', 'Mood')}
          {scale('energy', 'Energy')}
          <label className="block">
            <span className="mb-1 block text-xs text-muted-foreground">Slept, hours</span>
            <Input className="w-20" type="number" step="0.5" min={0} max={16} value={String(f.sleep ?? '')} onChange={(e) => set('sleep', e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted-foreground">Meds</span>
            <Input className="w-28" value={String(f.meds ?? '')} onChange={(e) => set('meds', e.target.value)} placeholder="y or n" />
          </label>
        </div>
        {line('said', 'Said I would', 'What you planned')}
        {line('did', 'Did', 'What happened')}
        {line('gap', 'Gap', 'What was between them')}
        {line('top3', "Tomorrow's top 3", 'One; two; three')}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button>Save</Button>
        </div>
      </form>
    </Modal>
  );
}

function Coach({ life, refresh }: { life: Life; refresh: () => void }) {
  const [form, setForm] = React.useState(false);
  const [n, setN] = React.useState(0);
  const m = life.coach[n];
  const a = life.agents.coach;
  const week = life.log.slice(0, 7).reverse();
  return (
    <div className="flex flex-col surface">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-2.5">
        <Dumbbell className="size-3.5 text-primary" />
        <span className="text-[13px] font-medium whitespace-nowrap">{m ? TOUCH[m.touch] : 'Coach'}</span>
        {m && <span className="text-[11px] whitespace-nowrap text-muted-foreground">{stamp(m.at)}</span>}
        <div className="flex-1" />
        {life.coach.length > 1 && (
          <>
            <Button size="xs" variant="ghost" disabled={n >= life.coach.length - 1} onClick={() => setN(n + 1)}>Earlier</Button>
            <Button size="xs" variant="ghost" disabled={n === 0} onClick={() => setN(n - 1)}>Later</Button>
          </>
        )}
        <RunButton id="coach" running={a?.running} refresh={refresh} />
      </div>
      <div className="private scrollbar-thin max-h-[340px] flex-1 overflow-y-auto px-4 py-3 text-[13px] leading-[1.6]">
        {m ? <Markdown text={m.text} /> : (
          <div className="py-6 text-center text-xs text-muted-foreground">
            {a?.enabled ? 'No message yet. The coach writes at its set times, or press Run now.' : 'The coach is off. Turn it on in Settings > Agents.'}
          </div>
        )}
      </div>
      <div className="flex items-center gap-3 border-t px-4 py-2.5">
        <div className="flex gap-1">
          {week.length === 0 && <span className="text-xs text-muted-foreground">No evening checks logged yet.</span>}
          {week.map((r) => {
            const score = BITS.reduce((s, b) => s + (r[b.k] ?? 0), 0);
            return (
              <Tip key={r.day} label={`${dayLabel(r.day)}: ${BITS.map((b) => `${b.label} ${r[b.k] ?? '-'}`).join('  ')}${r.mood ? `  mood ${r.mood}` : ''}`}>
                <span className={cn('grid size-6 place-items-center rounded text-[11px] font-medium tabular-nums',
                  score >= 4 ? 'bg-ok/15 text-ok' : score >= 2 ? 'bg-warn/15 text-warn' : 'bg-destructive/12 text-destructive')}>{score}</span>
              </Tip>
            );
          })}
        </div>
        <div className="flex-1" />
        <Button size="sm" variant="secondary" onClick={() => setForm(true)}><PenLine /> Evening check</Button>
      </div>
      <LogForm open={form} onClose={() => setForm(false)} last={life.log[0]} today={life.logDay ?? life.today} refresh={refresh} />
    </div>
  );
}

function RunButton({ id, running, refresh, label = 'Run now' }: { id: string; running?: boolean; refresh: () => void; label?: string }) {
  if (!isOwner(useMe())) return null;
  return (
    <Button size="xs" variant="ghost" disabled={running} onClick={() => act(api.post('/api/life/run', { id }), 'Started. It shows here when it is done.', refresh)}>
      <Play className={cn(running && 'animate-pulse')} /> {running ? 'Running' : label}
    </Button>
  );
}

// ---------- items ----------

function ItemRow({ i, today, onOpen, refresh }: { i: LifeItem; today: string; onOpen: () => void; refresh: () => void }) {
  const me = useMe();
  const K = KIND[i.kind as keyof typeof KIND] || KIND.todo;
  const due = dueLabel(i.due, today);
  const S = SOURCE[i.source];
  return (
    <div onClick={onOpen} className="group flex min-h-11 cursor-pointer items-center gap-3 border-b px-4 py-2 last:border-b-0 hover:bg-accent/50">
      {canAct(me, i.area) ? (
        <Tip label="Done">
          <button aria-label={`Mark done: ${i.title}`} onClick={(e) => { e.stopPropagation(); act(api.post('/api/life/item', { id: i.id, action: 'done' }), 'Done', refresh); }}
            className="grid size-[18px] shrink-0 place-items-center rounded-full border border-input text-transparent hover:border-ok hover:bg-ok/15 hover:text-ok">
            <Check className="size-3" />
          </button>
        </Tip>
      ) : <span className="size-[18px] shrink-0" />}
      <K.icon className="size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className={cn('truncate', isPrivate(i) && 'private')}>
          {i.suspicious && <Badge tone="bad" className="mr-1.5"><ShieldAlert /> Possible scam</Badge>}
          {i.title}
        </div>
      </div>
      {/* Fixed columns from md up, so amounts, due dates, areas and sources line up row to row. */}
      <span className={cn('amount shrink-0 text-xs tabular-nums md:w-[76px] md:text-right', !i.amount && 'hidden md:block')}>{i.amount ? money(i.amount) : ''}</span>
      <span className={cn('shrink-0 justify-end md:flex md:w-[132px]', due ? 'flex' : 'hidden')}>{due && <Badge tone={due.tone} className="max-w-full truncate">{due.text}</Badge>}</span>
      <span className="hidden w-[76px] shrink-0 md:flex"><Tag area={i.area} /></span>
      <span className="hidden w-[84px] shrink-0 items-center gap-1 text-[11px] text-muted-foreground md:flex">{S && <><S.icon className="size-3" />{S.label}</>}</span>
    </div>
  );
}

function ItemSheet({ i, today, onClose, refresh }: { i: LifeItem | null; today: string; onClose: () => void; refresh: () => void }) {
  const [wish, setWish] = React.useState('');
  const [draft, setDraft] = React.useState('');
  const [busy, setBusy] = React.useState('');
  React.useEffect(() => { setWish(''); setDraft(i?.draft || ''); setBusy(''); }, [i?.id]);
  if (!i) return <Sheet open={false} />;
  const run = async (action: string, extra: object, ok: string, close = true) => {
    setBusy(action);
    const r = await act(api.post<{ draft?: string }>('/api/life/item', { id: i.id, action, ...extra }), ok, refresh);
    setBusy('');
    if (r && close) onClose();
    return r;
  };
  const K = KIND[i.kind as keyof typeof KIND] || KIND.todo;
  const due = dueLabel(i.due, today);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={<span className={cn(isPrivate(i) && 'private')}>{i.title}</span>} description={`${K.label} · from ${SOURCE[i.source]?.label || i.source} · found ${stamp(i.createdAt)}`}>
        <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {i.suspicious && (
            <div className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-[12.5px]">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
              This may be a scam. Do not use links or phone numbers from the message; reach the company the way you normally do.
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {due && <Badge tone={due.tone}><Clock /> {due.text}</Badge>}
            {i.amount ? <Badge><span className="amount">{money(i.amount)}</span></Badge> : null}
            {i.write && <Badge tone="ok"><Check /> In Reminders</Badge>}
            {i.snooze && i.snooze > today && <Badge>Hidden until {dayLabel(i.snooze)}</Badge>}
            {i.status !== 'open' && <Badge tone="ok" className="capitalize">{i.status}</Badge>}
          </div>
          {i.why && <p className="private text-[13px] leading-[1.6]"><Amounts text={i.why} /></p>}
          {i.mail && (
            <div className="surface px-3.5 py-3 text-[12.5px]">
              <div className="private font-medium">{i.mail.subject}</div>
              <div className="private mt-0.5 text-muted-foreground">{i.mail.from} · {stamp(i.mail.at)} · {i.mail.account}</div>
              <Button size="xs" variant="secondary" className="mt-2.5" onClick={() => act(api.post('/api/life/item', { id: i.id, action: 'openMail' }), 'Opened in Mail')}>
                <Mail /> Open in Mail
              </Button>
            </div>
          )}
          {i.mail && !i.suspicious && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted-foreground">Reply</div>
              {!draft ? (
                <>
                  <Textarea rows={2} value={wish} onChange={(e) => setWish(e.target.value)} placeholder="What do you want to say? A few words are enough. Leave empty for a plain, polite answer." />
                  <Button size="sm" variant="secondary" className="mt-2" disabled={busy === 'draft'} onClick={async () => {
                    const r = await run('draft', { text: wish }, 'Draft ready', false);
                    if (r?.draft) setDraft(r.draft);
                  }}>
                    <PenLine /> {busy === 'draft' ? 'Writing…' : 'Write a draft'}
                  </Button>
                </>
              ) : (
                <>
                  <Textarea rows={9} value={draft} onChange={(e) => setDraft(e.target.value)} className="private leading-[1.55]" />
                  <div className="mt-2 flex items-center gap-2">
                    <Button size="sm" disabled={busy === 'openDraft'} onClick={() => run('openDraft', { text: draft }, 'The reply is open in Mail. You send it.', false)}>
                      <Reply /> Open the reply in Mail
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDraft('')}>Start over</Button>
                    <span className="text-[11px] text-muted-foreground">Marshal never sends. You press Send in Mail.</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
          {i.status === 'open' ? (
            <>
              <Button size="sm" disabled={Boolean(busy)} onClick={() => run('done', {}, 'Done')}><Check /> Done</Button>
              {!i.write && !i.suspicious && (
                <Button size="sm" variant="secondary" disabled={Boolean(busy)} onClick={() => run('remind', {}, 'Added to Reminders', false)}><AlarmClock /> Remind me</Button>
              )}
              <Select aria-label="Hide until" value="" disabled={Boolean(busy)} onChange={(e) => e.target.value && run('snooze', { until: e.target.value }, 'Hidden until then')} className="h-7 text-xs">
                <option value="">Hide until…</option>
                <option value={addDays(today, 1)}>Tomorrow</option>
                <option value={addDays(today, 3)}>In 3 days</option>
                <option value={addDays(today, 7)}>Next week</option>
                <option value={addDays(today, 30)}>In a month</option>
              </Select>
              <div className="flex-1" />
              <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => run('dismissed', {}, 'Dismissed')}><X /> Not needed</Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => run('reopen', {}, 'Open again')}><Undo2 /> Open again</Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ---------- reports ----------

function ReportCard({ id, title, icon: Icon, r, life, refresh }: { id: string; title: string; icon: typeof Mail; r?: LifeReport; life: Life; refresh: () => void }) {
  const a = life.agents[id];
  return (
    <div className="surface">
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <Icon className="size-3.5 text-primary" />
        <span className="text-[13px] font-medium">{title}</span>
        {r && <span className="text-[11px] text-muted-foreground">{stamp(r.at)}</span>}
        <div className="flex-1" />
        {a?.last && !a.last.ok && <Tip label={a.last.did}><Badge tone="bad">Last run failed</Badge></Tip>}
        <RunButton id={id} running={a?.running} refresh={refresh} />
      </div>
      {r ? (
        <div className="private px-4 py-3">
          <p className="text-[13.5px] leading-[1.55] font-medium"><Amounts text={r.headline} /></p>
          <ul className="mt-2.5 space-y-1.5">
            {r.lines.map((l, n) => (
              <li key={n} className="flex gap-2 text-[12.5px] leading-[1.55] text-muted-foreground">
                <span className="mt-[7px] size-1 shrink-0 rounded-full bg-muted-foreground/50" /><span><Amounts text={l} /></span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="px-4 py-6 text-center text-xs text-muted-foreground">
          {a?.enabled === false ? 'This agent is off in Settings.' : 'No report yet. It runs on its day, or press Run now.'}
        </div>
      )}
    </div>
  );
}

// ---------- deadlines ----------

type Draft = Deadline & { repeat: boolean };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DEADLINE_AREAS = AREA_ORDER.filter((a) => !['system', 'mail', 'coach'].includes(a));

function DeadlineEditor({ open, onClose, list, refresh }: { open: boolean; onClose: () => void; list: Deadline[]; refresh: () => void }) {
  const me = useMe();
  // Only the areas this person may change; a new deadline starts in Home when they have it.
  const areas = DEADLINE_AREAS.filter((a) => canAct(me, a));
  const first = areas.includes('home') ? 'home' : areas[0];
  const [rows, setRows] = React.useState<Draft[]>([]);
  React.useEffect(() => { if (open) setRows(list.map((d) => ({ ...d, repeat: Boolean(d.monthly) }))); }, [open]);
  const set = (n: number, change: Partial<Draft>) => setRows((r) => r.map((x, k) => (k === n ? { ...x, ...change } : x)));
  const save = async () => {
    const out = rows.filter((r) => r.title.trim()).map((r) => (r.repeat
      ? { id: r.id, title: r.title, monthly: r.monthly || 1, months: r.months, lead: r.lead, area: r.area }
      : { id: r.id, title: r.title, date: r.date, lead: r.lead, area: r.area }));
    const r = await act(api.post('/api/life/deadlines', { list: out }), 'Saved', refresh);
    if (r) onClose();
  };
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="max-w-[720px]" title="Deadlines" description="Dated items show up at the start of their lead time and again the day before. Repeating ones come back each month.">
        <div className="scrollbar-thin flex-1 space-y-2 overflow-y-auto px-5 py-4">
          {rows.length === 0 && <div className="py-8 text-center text-xs text-muted-foreground">Nothing yet. Add a tax date, a renewal or a home task.</div>}
          {rows.map((r, n) => (
            <div key={n} className="surface p-3">
              <div className="flex gap-2">
                <Input value={r.title} onChange={(e) => set(n, { title: e.target.value })} placeholder="What is due" />
                <Tip label="Remove"><Button size="icon" variant="ghost" onClick={() => setRows((x) => x.filter((_, k) => k !== n))}><Trash2 /></Button></Tip>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Select className="h-7 text-xs" value={r.repeat ? 'monthly' : 'once'} onChange={(e) => set(n, { repeat: e.target.value === 'monthly' })}>
                  <option value="once">Once, on</option>
                  <option value="monthly">Every month, on day</option>
                </Select>
                {r.repeat ? (
                  <>
                    <Input className="h-7 w-16 text-xs" type="number" min={1} max={28} value={r.monthly ?? 1} onChange={(e) => set(n, { monthly: Number(e.target.value) })} />
                    <div className="flex gap-0.5">
                      {MONTHS.map((m, k) => {
                        const on = !r.months?.length || r.months.includes(k + 1);
                        return (
                          <button key={m} type="button" onClick={() => {
                            const all = r.months?.length ? r.months : MONTHS.map((_, x) => x + 1);
                            const next = all.includes(k + 1) ? all.filter((x) => x !== k + 1) : [...all, k + 1].sort((a, b) => a - b);
                            set(n, { months: next.length === 12 ? undefined : next });
                          }} className={cn('rounded px-1 py-0.5 text-[10.5px]', on ? 'bg-primary/15 text-primary' : 'text-muted-foreground/60 hover:bg-accent')}>{m}</button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <Input className="h-7 w-[150px] text-xs" type="date" value={r.date || ''} onChange={(e) => set(n, { date: e.target.value })} />
                )}
                <span>show</span>
                <Input className="h-7 w-16 text-xs" type="number" min={0} max={120} value={r.lead} onChange={(e) => set(n, { lead: Number(e.target.value) })} />
                <span>days before, in</span>
                <Select className="h-7 text-xs" aria-label="Area" value={r.area || 'home'} onChange={(e) => set(n, { area: e.target.value })}>
                  {areas.map((a) => <option key={a} value={a}>{AREA_LABEL[a]}</option>)}
                </Select>
              </div>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => setRows((r) => [...r, { title: '', date: '', lead: 7, repeat: false, area: first }])}><Plus /> Add a deadline</Button>
        </div>
        <div className="flex justify-end gap-2 border-t px-5 py-3">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save}>Save</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ---------- reminders ----------

const ymdOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// The Reminders app's priority: 1 to 4 high, 5 medium, 6 to 9 low, 0 none.
const priorityOf = (p: number) => (p >= 1 && p <= 4 ? 'High' : p === 5 ? 'Medium' : p >= 6 ? 'Low' : '');
const rank = (p: number) => (p >= 1 ? p : 10);

function ReminderRow({ r, today, onDone }: { r: AppleReminder; today: string; onDone: () => void }) {
  const due = r.due ? dueLabel(ymdOf(r.due), today) : null;
  const pr = priorityOf(r.priority);
  return (
    <div className="flex min-h-11 items-center gap-3 border-b px-4 py-2 last:border-b-0">
      <Tip label="Done">
        <button aria-label={`Mark done: ${r.title}`} onClick={onDone}
          className="grid size-[18px] shrink-0 place-items-center rounded-full border border-input text-transparent hover:border-ok hover:bg-ok/15 hover:text-ok">
          <Check className="size-3" />
        </button>
      </Tip>
      <span className="private min-w-0 flex-1 truncate">{r.title}</span>
      {/* Fixed columns from md up, so priorities and due dates line up row to row. */}
      <span className={cn('shrink-0 md:flex md:w-[70px] md:justify-end', pr ? 'flex' : 'hidden')}>{pr && <Badge tone={pr === 'High' ? 'warn' : 'neutral'}>{pr}</Badge>}</span>
      <span className={cn('shrink-0 justify-end md:flex md:w-[150px]', due ? 'flex' : 'hidden')}>
        {due && <Badge tone={due.tone} className="max-w-full truncate">{due.text}{r.timed && r.due ? `, ${time(r.due)}` : ''}</Badge>}
      </span>
    </div>
  );
}

// The open reminders from the Reminders app, by list. Ticking one marks it done there; Undo opens it again.
function Reminders({ life, refresh }: { life: Life; refresh: () => void }) {
  const [ticked, setTicked] = React.useState<AppleReminder[]>([]);
  if (!life.remindersOn) {
    return (
      <Empty icon={<ListChecks />} title="Reminders is off">
        Turn on Reminders in Settings, under Privacy and data, and your open reminders show here by list.
        <div className="mt-3"><Button size="sm" variant="secondary" onClick={() => navigate('/settings/privacy')}>Open Settings</Button></div>
      </Empty>
    );
  }
  const gone = new Set(ticked.map((r) => r.id));
  const open = (life.reminders ?? []).filter((r) => !gone.has(r.id));
  const set = async (r: AppleReminder, completed: boolean) => {
    const ok = await act(api.post('/api/life/reminder', { id: r.id, completed }), completed ? 'Done in Reminders' : 'Open again');
    if (ok) setTicked((t) => (completed ? [r, ...t] : t.filter((x) => x.id !== r.id)));
    refresh();
  };
  const order = (a: AppleReminder, b: AppleReminder) => (a.due || '9999').localeCompare(b.due || '9999') || rank(a.priority) - rank(b.priority) || a.title.localeCompare(b.title);
  const lists = [...new Set(open.map((r) => r.list))].sort((a, b) => a.localeCompare(b));
  return (
    <>
      {open.length === 0 && <Empty icon={<Check />} title="No open reminders">What you add in the Reminders app, and what Marshal adds for you, shows here.</Empty>}
      {lists.map((name) => {
        const xs = open.filter((r) => r.list === name).sort(order);
        return (
          <Section key={name} title={name} count={xs.length}>
            <div className="overflow-hidden surface">{xs.map((r) => <ReminderRow key={r.id} r={r} today={life.today} onDone={() => set(r, true)} />)}</div>
          </Section>
        );
      })}
      {ticked.length > 0 && (
        <Section title="Done just now" count={ticked.length}>
          <div className="overflow-hidden surface opacity-75">
            {ticked.map((r) => (
              <div key={r.id} className="flex min-h-9 items-center gap-3 border-b px-4 py-1.5 text-xs last:border-b-0">
                <span className="private min-w-0 flex-1 truncate line-through">{r.title}</span>
                <Button size="xs" variant="ghost" onClick={() => set(r, false)}><Undo2 /> Undo</Button>
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

// ---------- page ----------

export function LifePage({ state, refresh: refreshState }: { state: State; refresh: () => void }) {
  const { data: life, error, refresh: reload } = usePoll<Life>('/api/life', 6000);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [showDone, setShowDone] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [area, setArea] = React.useState<string | null>(null);
  const me = useMe();
  const evenings = useInsights().data?.life;
  const refresh = () => { reload(); refreshState(); };
  const today = life?.today ?? '';
  const asksAll = life?.questions.filter((q) => !q.answer) ?? [];
  const allOpen = life?.items.filter((i) => i.status === 'open' && !(i.snooze && i.snooze > today)) ?? [];
  const soonAll = allOpen.filter((i) => i.due && i.due <= addDays(today, 2));
  const tabs: TabDef[] = [
    { id: 'tasks', label: 'Tasks', icon: ListTodo, count: asksAll.length + soonAll.length || undefined, signal: asksAll.length > 0 },
    ...(isOwner(me) ? [{ id: 'reminders', label: 'Reminders', icon: ListChecks, count: life?.reminders?.length || undefined }] : []),
    { id: 'calendar', label: canSee(me, 'calendar') ? 'Calendar' : 'Deadlines', icon: CalendarDays },
    ...(canSee(me, 'coach') ? [{ id: 'coach', label: 'Coach', icon: Dumbbell }] : []),
    ...(canSee(me, 'money') || canSee(me, 'career') ? [{ id: 'checks', label: 'Weekly checks', icon: ClipboardCheck }] : []),
    { id: 'history', label: 'History', icon: HistoryIcon },
  ];
  const tab = useTab('/life', tabs);
  if (!life) return (<><PageHeader title="Life" /><div className="grid flex-1 place-items-center text-muted-foreground">{error ? `Cannot load: ${error}` : 'Loading…'}</div></>);

  const shown = (a: string) => !area || area === a;
  const counts: Record<string, number> = {};
  for (const x of [...allOpen.map((i) => i.area), ...asksAll.map((q) => q.tag)]) counts[x] = (counts[x] || 0) + 1;
  const open = allOpen.filter((i) => shown(i.area)).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const soon = open.filter((i) => i.due && i.due <= addDays(today, 2));
  const later = open.filter((i) => !soon.includes(i));
  const hidden = life.items.filter((i) => i.status === 'open' && i.snooze && i.snooze > today);
  const done = life.items.filter((i) => i.status !== 'open').slice(0, 30);
  const asks = asksAll.filter((q) => shown(q.tag));
  const decided = life.questions.filter((q) => q.answer).slice(0, 20);
  const writes = life.writes.filter((w) => !w.undone).slice(0, 12);
  const decisions = life.decisions.filter((d) => shown(d.area));
  const mail = life.agents.mail;
  const table = (list: LifeItem[]) => (
    <div className="overflow-hidden surface">
      {list.map((i) => <ItemRow key={i.id} i={i} today={today} onOpen={() => setOpenId(i.id)} refresh={refresh} />)}
    </div>
  );
  const upcoming = life.deadlines.map((d) => ({ d, when: d.monthly ? `Day ${d.monthly} of ${d.months?.length ? d.months.map((m) => MONTHS[m - 1]).join(', ') : 'every month'}` : d.date ? dayLabel(d.date) : '' }))
    .sort((a, b) => (a.d.date || '0').localeCompare(b.d.date || '0'));
  const filter = <div className="mb-5"><AreaFilter counts={counts} value={area} onChange={setArea} /></div>;

  return (
    <>
      <PageHeader title="Life" sub={`${dayLabel(today)} · ${allOpen.length} open${soonAll.length ? `, ${soonAll.length} due soon` : ''}${asksAll.length ? ` · ${asksAll.length} to decide` : ''}`}>
        {state.paused && <Badge tone="warn">Paused</Badge>}
        {isOwner(me) && mail?.last && <span className="hidden text-[11px] whitespace-nowrap text-muted-foreground lg:inline">Mail checked {stamp(mail.last.at)}{mail.last.ok ? '' : ' (failed)'}</span>}
        {isOwner(me) && <RunButton id="mail" running={mail?.running} refresh={refresh} label="Check mail" />}
        {isOwner(me) && <Button size="sm" variant="secondary" onClick={() => navigate('/settings/agents')}>Agents</Button>}
      </PageHeader>
      <PageTabs base="/life" tabs={tabs} active={tab} title="Life" />
      <TabPages active={tab} pages={{
        tasks: () => (
            <>
              {filter}
              {asks.length > 0 && (
                <Section title="Decide" count={asks.length}>
                  <div className="space-y-2.5">{asks.map((q) => <QuestionCard key={q.id} q={q} refresh={refresh} />)}</div>
                </Section>
              )}
              <Section title="Due soon" count={soon.length}>
                {soon.length ? table(soon) : <div className="rounded-lg border border-dashed px-4 py-5 text-center text-xs text-muted-foreground">Nothing due in the next two days.</div>}
              </Section>
              <Section title="Open" count={later.length} className="mb-0" action={(hidden.length > 0 || done.length > 0) && (
                <Button size="xs" variant="ghost" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} hidden and finished ({hidden.length + done.length})</Button>
              )}>
                {later.length ? table(later) : (
                  <Empty icon={<Check />} title="Nothing else is open">Bills, deadlines, appointments and people waiting on you land here from mail, your deadlines and the weekly checks.</Empty>
                )}
                {showDone && (hidden.length > 0 || done.length > 0) && (
                  <div className="mt-3 overflow-hidden surface opacity-75">
                    {[...hidden, ...done].map((i) => (
                      <div key={i.id} onClick={() => setOpenId(i.id)} className="flex min-h-9 cursor-pointer items-center gap-3 border-b px-4 py-1.5 text-xs last:border-b-0 hover:bg-accent/50">
                        <span className={cn('min-w-0 flex-1 truncate', i.status !== 'open' && 'line-through', isPrivate(i) && 'private')}>{i.title}</span>
                        <span className="shrink-0 text-muted-foreground capitalize">{i.status === 'open' ? `hidden until ${dayLabel(i.snooze!)}` : i.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Section>
            </>
        ),
        reminders: () => <Reminders life={life} refresh={refresh} />,
        calendar: () => (
            <>
              <div className={cn('grid gap-x-6', canSee(me, 'calendar') && 'md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]')}>
                {canSee(me, 'calendar') && (
                  <Section title="Today and tomorrow" count={life.agenda.length}>
                    <Agenda events={life.agenda} today={today} />
                  </Section>
                )}
                <Section title="Deadlines" count={life.deadlines.length} action={me?.role !== 'viewer' && <Button size="xs" variant="ghost" onClick={() => setEditing(true)}><PenLine /> Edit</Button>}>
                  <div className="overflow-hidden surface">
                    {upcoming.length === 0 && <div className="px-4 py-5 text-center text-xs text-muted-foreground">No deadlines yet. Add tax dates, renewals and home tasks.</div>}
                    {upcoming.map(({ d, when }, n) => (
                      <div key={d.id || n} className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b px-4 py-1.5 text-[12.5px] last:border-b-0 sm:grid-cols-[minmax(0,1fr)_84px_150px]">
                        <span className="truncate">{d.title}</span>
                        <span className="hidden sm:block"><Tag area={d.area || 'home'} /></span>
                        <span className="truncate text-right text-muted-foreground tabular-nums">{when}</span>
                      </div>
                    ))}
                  </div>
                </Section>
              </div>
              <Section title="Added by Marshal" count={writes.length} className="mb-0">
                <div className="overflow-hidden surface">
                  {writes.length === 0 && <div className="px-4 py-5 text-center text-xs text-muted-foreground">Reminders and events Marshal adds show here, each with an undo.</div>}
                  {writes.map((w) => (
                    <div key={w.id} className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b px-4 py-1.5 text-[12.5px] last:border-b-0 sm:grid-cols-[minmax(0,1fr)_170px_80px]">
                      <span className="truncate"><span className="text-muted-foreground capitalize">{w.cmd}:</span> <span className="private">{w.title}</span></span>
                      <span className="hidden text-muted-foreground tabular-nums sm:block">{stamp(w.at)}</span>
                      <span className="flex justify-end"><Button size="xs" variant="ghost" onClick={() => act(api.post('/api/life/undo', { id: w.id }), 'Undone', refresh)}><Undo2 /> Undo</Button></span>
                    </div>
                  ))}
                </div>
              </Section>
            </>
        ),
        coach: () => (
            <>
              <Section title="Latest from the coach"><Coach life={life} refresh={refresh} /></Section>
              {evenings && <Evenings rows={evenings} />}
            </>
        ),
        checks: () => (
            <Section title="This week" className="mb-0">
              <div className="grid gap-4 md:grid-cols-2">
                {canSee(me, 'money') && <ReportCard id="money" title="Money" icon={Wallet} r={life.reports.money} life={life} refresh={refresh} />}
                {canSee(me, 'career') && <ReportCard id="career" title="Career" icon={Briefcase} r={life.reports.career} life={life} refresh={refresh} />}
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">Money reports facts from your accounts. It never trades and never says what to buy or sell. Career is not legal advice.</p>
            </Section>
        ),
        history: () => (
            <>
              {filter}
              {life.decisions.length > 0 ? (
                <Section title="Decisions" count={decisions.length} className="mb-0" action={<span className="hidden text-[11px] text-muted-foreground sm:inline">Also in your vault: Projects/Marshal/decisions.md</span>}>
                  <div className="overflow-hidden surface">
                    {decisions.length === 0 && <div className="px-4 py-5 text-center text-xs text-muted-foreground">No decisions in this area yet.</div>}
                    {decisions.map((d, n) => (
                      <div key={`${d.at}${n}`} className="grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-0.5 border-b px-4 py-2.5 text-[12.5px] last:border-b-0 md:grid-cols-[130px_76px_minmax(0,1fr)_minmax(0,0.7fr)_110px] md:items-baseline">
                        <span className="text-muted-foreground tabular-nums">{stamp(d.at)}</span>
                        <span className="hidden md:block"><Tag area={d.area} /></span>
                        <span className="private text-muted-foreground">{d.project ? `${d.project}: ` : ''}{d.url ? <a href={d.url} target="_blank" rel="noreferrer" className="hover:underline">{d.what}</a> : d.what}</span>
                        <span className="private font-medium">{d.choice}</span>
                        <span className="hidden truncate text-right text-muted-foreground md:block">{d.by}</span>
                      </div>
                    ))}
                  </div>
                </Section>
              ) : decided.length > 0 ? (
                <Section title="Decided" count={decided.length} className="mb-0">
                  <div className="overflow-hidden surface">
                    {decided.map((q) => (
                      <div key={q.id} className="private grid gap-x-4 gap-y-0.5 border-b px-4 py-2.5 text-[12.5px] last:border-b-0 md:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] md:items-baseline">
                        <span className="text-muted-foreground">{q.question}</span><span className="font-medium">{q.answer}</span>
                      </div>
                    ))}
                  </div>
                </Section>
              ) : (
                <Empty icon={<Check />} title="No decisions yet">What you decide on the Tasks tab, and the choices Marshal logs for you, land here.</Empty>
              )}
            </>
        ),
      }} />
      <ItemSheet i={life.items.find((i) => i.id === openId) || null} today={today} onClose={() => setOpenId(null)} refresh={refresh} />
      <DeadlineEditor open={editing} onClose={() => setEditing(false)} list={life.deadlines} refresh={refresh} />
    </>
  );
}
