import * as React from 'react';
import {
  Activity, Bell, Bot, CalendarDays, Check, Copy, Cpu, ExternalLink, KeyRound, FolderGit2, Lock, Monitor, Pause, Play, Plug, RotateCcw, ShieldCheck, SlidersHorizontal, TriangleAlert, Users,
} from 'lucide-react';
import { api, usePoll, type Connection, type ActivityRow, type AgentConfig, type People, type Person, type Provider, type Subscription, type Setting, type SettingsData, type State } from '@/lib/api';
import { ModelPicker, planBlock, providerModels, useProviders } from '@/components/model-picker';
import { COMPANIES, modelColor, modelId, modelKey, modelLabel, PROVIDER_LABEL, SUBSCRIPTIONS } from '@/lib/models';
import { navigate, usePath } from '@/lib/router';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ChipList, CommitInput, Select } from '@/components/ui/field';
import { Tip } from '@/components/ui/tooltip';
import { act, AREA_LABEL, AREA_ORDER, Dot, PageHeader, Tag } from '@/components/common';

const SECTIONS = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, sub: 'Your name, the daily rhythm and the big off switch.' },
  { id: 'agents', label: 'Agents', icon: Bot, sub: 'Who works for you: what each one does, reads, when it runs and on which model.' },
  { id: 'privacy', label: 'Privacy and data', icon: ShieldCheck, sub: 'What Marshal may read, what it keeps, and how to delete it.' },
  { id: 'connections', label: 'Connections', icon: Plug, sub: 'Everything Marshal talks to, checked without using any of your plan, and the one step that fixes what is off.' },
  { id: 'notifications', label: 'Notifications', icon: Bell, sub: 'What pings you, where, and when it stays quiet.' },
  { id: 'calendar', label: 'Calendar and reminders', icon: CalendarDays, sub: 'Where Marshal may write, and how much.' },
  { id: 'models', label: 'Models and limits', icon: Cpu, sub: 'Which model does which kind of project work, and the weekly caps.' },
  { id: 'projects', label: 'Projects', icon: FolderGit2, sub: 'Rules that apply to every project.' },
  { id: 'sharing', label: 'Sharing', icon: Users, sub: 'Who else can open Marshal, from where, and what they see and do.' },
  { id: 'display', label: 'Display', icon: Monitor, sub: 'How this console looks.' },
  { id: 'activity', label: 'Activity log', icon: Activity, sub: 'Every time an agent read something or wrote to your calendar. No message text is kept.' },
] as const;

const stamp = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

type Ctx = { data: SettingsData; set: (key: string, value: unknown) => void; refresh: () => void; providers: Provider[]; plans: Subscription[] };

function Card({ title, children, action }: { title?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-5">
      {(title || action) && (
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold">{title}</h3>{action}
        </div>
      )}
      <div className="overflow-hidden surface">{children}</div>
    </div>
  );
}

function Line({ label, help, children, tone }: { label: React.ReactNode; help?: React.ReactNode; children?: React.ReactNode; tone?: 'bad' }) {
  return (
    <div className="flex min-h-12 flex-col gap-2.5 border-b px-4 py-3 last:border-b-0 sm:flex-row sm:items-center sm:gap-6 sm:py-2.5">
      <div className="min-w-0 flex-1">
        <div className={cn('text-[13px] font-medium', tone === 'bad' && 'text-destructive')}>{label}</div>
        {help && <div className="mt-0.5 max-w-[520px] text-xs leading-[1.5] text-muted-foreground">{help}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:flex-nowrap">{children}</div>
    </div>
  );
}

function Control({ s, ctx }: { s: Setting; ctx: Ctx }) {
  const v = ctx.data.values[s.key];
  const cals = ctx.data.calendars;
  if (s.key === 'calendar.name' || s.key === 'calendar.list') {
    const list = (s.key === 'calendar.name' ? cals?.events : cals?.reminders)?.filter((c) => c.writable) || [];
    const def = s.key === 'calendar.name' ? cals?.defaultCalendar : cals?.defaultList;
    if (list.length) {
      return (
        <Select aria-label={s.label} value={String(v || '')} onChange={(e) => ctx.set(s.key, e.target.value)}>
          <option value="">Default{def ? ` (${def})` : ''}</option>
          {list.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </Select>
      );
    }
  }
  if (s.type === 'select' && s.providers) {
    return <ModelPicker label={s.label} value={String(v)} claude={s.options!} providers={ctx.providers} plans={ctx.plans} job={s.job || 'quick'} onChange={(x) => ctx.set(s.key, x)} />;
  }
  switch (s.type) {
    case 'bool': return <Switch aria-label={s.label} checked={v === true} onCheckedChange={(x) => ctx.set(s.key, x)} />;
    case 'number': return (
      <CommitInput aria-label={s.label} className="w-20 text-right tabular-nums" type="number" min={s.min} max={s.max} value={String(v ?? '')}
        onCommit={(x) => ctx.set(s.key, Number(x))} />
    );
    case 'time': return <CommitInput aria-label={s.label} className="w-[110px] tabular-nums" type="time" value={String(v ?? '')} onCommit={(x) => ctx.set(s.key, x)} />;
    case 'select': return (
      <Select aria-label={s.label} value={String(v)} onChange={(e) => ctx.set(s.key, e.target.value)}>
        {s.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    );
    case 'list': {
      const on = (v as string[]) || [];
      // A list with fixed options (money sources) is a set of checkboxes; any number of them can be on.
      if (s.options) return (
        <div className="flex flex-wrap justify-end gap-x-4 gap-y-1.5">
          {s.options.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-center gap-2 text-[13px] whitespace-nowrap">
              <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={on.includes(o.value)}
                onChange={(e) => ctx.set(s.key, e.target.checked ? [...on, o.value] : on.filter((x) => x !== o.value))} />
              {o.label}
            </label>
          ))}
        </div>
      );
      return <ChipList value={on} onChange={(x) => ctx.set(s.key, x)} placeholder="Add, then Enter" />;
    }
    default: return <CommitInput aria-label={s.label} className="w-[260px]" value={String(v ?? '')} placeholder="Not set" onCommit={(x) => ctx.set(s.key, x)} />;
  }
}

function Rows({ keys, ctx, title }: { keys: string[]; ctx: Ctx; title?: string }) {
  const list = keys.map((k) => ctx.data.schema.find((s) => s.key === k)).filter((s): s is Setting => Boolean(s));
  if (!list.length) return null;
  return <Card title={title}>{list.map((s) => <Line key={s.key} label={s.label} help={s.help}><Control s={s} ctx={ctx} /></Line>)}</Card>;
}
const keysOf = (ctx: Ctx, section: string, not: string[] = []) => ctx.data.schema.filter((s) => s.section === section && !not.includes(s.key)).map((s) => s.key);

// Destructive: the first click arms it, the second within a few seconds does it.
function Confirm({ label, onConfirm, armed: armedLabel = 'Click again to delete', tone = 'destructive' }: { label: string; onConfirm: () => void; armed?: string; tone?: 'destructive' | 'default' }) {
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button size="sm" variant={armed ? tone : 'secondary'} onClick={() => { if (!armed) return setArmed(true); setArmed(false); onConfirm(); }}>
      {armed ? armedLabel : label}
    </Button>
  );
}

// ---------- sections ----------

function General({ ctx }: { ctx: Ctx }) {
  const paused = ctx.data.values['general.paused'] === true;
  return (
    <>
      <div className={cn('mb-5 flex flex-wrap items-center gap-4 rounded-lg border px-4 py-3.5 sm:flex-nowrap', paused ? 'border-warn/40 bg-warn/10' : 'bg-card')}>
        <div className={cn('grid size-9 shrink-0 place-items-center rounded-lg', paused ? 'bg-warn/20 text-warn' : 'bg-ok/15 text-ok')}>{paused ? <Pause className="size-4" /> : <Play className="size-4" />}</div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{paused ? 'Marshal is paused' : 'Marshal is running'}</div>
          <div className="text-xs text-muted-foreground">{paused ? 'No agent starts and no model is called. Nothing is lost; it picks up where it stopped.' : 'Agents start on their schedules and when you ask. Pause stops all of it at once.'}</div>
        </div>
        <Button variant={paused ? 'default' : 'secondary'} onClick={() => ctx.set('general.paused', !paused)}>{paused ? <><Play /> Resume</> : <><Pause /> Pause everything</>}</Button>
      </div>
      <Rows ctx={ctx} title="You" keys={['name']} />
      <Rows ctx={ctx} title="Less for you to do" keys={['detail', 'plan.auto', 'asks.auto']} />
      <Rows ctx={ctx} title="The day" keys={['plan.time', 'plan.maxQuestions', 'eveningAt']} />
      <Rows ctx={ctx} title="Coach" keys={['coach.sheetId', 'coach.sheetLog']} />
      <Rows ctx={ctx} title="Your vault" keys={['vault.decisions']} />
      <Rows ctx={ctx} title="This Mac" keys={['keepAwake', 'selfUpdate']} />
    </>
  );
}

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIER_HELP: Record<string, string> = { haiku: 'Haiku: fast and cheap', sonnet: 'Sonnet: good everyday work for less of your usage', opus: 'Opus: strong everyday work', fable: 'Fable: the deepest thinking, used sparingly' };

function AgentCard({ a, ctx }: { a: AgentConfig; ctx: Ctx }) {
  const [text, setText] = React.useState(a.instructions || '');
  const [times, setTimes] = React.useState((a.times || []).join(', '));
  React.useEffect(() => setText(a.instructions || ''), [a.instructions]);
  React.useEffect(() => setTimes((a.times || []).join(', ')), [(a.times || []).join()]);
  const change = (c: object | null, ok = 'Saved') => act(api.post('/api/settings/agent', { id: a.id, change: c }), ok, ctx.refresh);
  const coach = ctx.data.coach;
  const saveTimes = () => {
    const list = times.split(/[,\s]+/).filter(Boolean).map((t) => (/^\d:\d\d$/.test(t) ? `0${t}` : t));
    if (list.join() !== (a.times || []).join()) change({ times: list });
  };
  return (
    <div className={cn('mb-4 overflow-hidden surface', !a.enabled && 'opacity-70')}>
      <div className="flex items-start gap-3 px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Dot tone={!a.enabled ? 'neutral' : a.running ? 'run' : a.last && !a.last.ok ? 'bad' : 'ok'} pulse={a.running} />
            <span className="text-[14px] font-semibold">{a.name}</span>
            {a.changed && <Badge tone="primary">Changed</Badge>}
            {a.id === 'coach' && <Badge tone={coach.live ? 'ok' : 'neutral'}>{coach.live ? 'Live: it messages you' : coach.held ? 'Console only' : `Trial: ${coach.clean} of ${coach.need} clean days`}</Badge>}
          </div>
          <p className="mt-1 max-w-[560px] text-[12.5px] leading-[1.5] text-muted-foreground">{a.job}</p>
        </div>
        <Switch aria-label={`${a.name} on`} checked={a.enabled} onCheckedChange={(v) => change({ enabled: v }, `${a.name} ${v ? 'on' : 'off'}`)} />
      </div>
      <div className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-3 border-t px-4 py-3.5 text-[12.5px]">
        <div className="pt-1.5 text-muted-foreground">Model</div>
        <div className="flex items-center gap-2">
          {a.tier === 'none' ? <span className="pt-1.5 text-muted-foreground">Plain code. It calls no model and costs nothing.</span> : (
            <>
              {a.providers ? (
                <ModelPicker label={`${a.name} model`} value={a.tier} providers={ctx.providers} plans={ctx.plans} job={a.id} onChange={(t) => change({ tier: t })}
                  claude={['haiku', 'sonnet', 'opus', 'fable'].map((t) => ({ value: t, label: cap(t) }))} />
              ) : (
                <Select aria-label={`${a.name} model`} value={a.tier} onChange={(e) => change({ tier: e.target.value })}>
                  {['haiku', 'sonnet', 'opus', 'fable'].map((t) => <option key={t} value={t}>{cap(t)}</option>)}
                </Select>
              )}
              <span className="text-xs text-muted-foreground">{TIER_HELP[a.tier] || (a.tier.includes(':') ? (SUBSCRIPTIONS.has(modelKey(a.tier)) ? 'On your plan. If it does not answer or its limit runs out, Claude does the job.' : 'If it does not answer, Claude does the job.') : '')}</span>
            </>
          )}
        </div>
        {a.times && (
          <>
            <div className="pt-1.5 text-muted-foreground">Runs at</div>
            <div className="flex flex-wrap items-center gap-3">
              <input aria-label={`${a.name} times`} value={times} onChange={(e) => setTimes(e.target.value)} onBlur={saveTimes} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                className="h-8 w-[190px] rounded-md border border-input bg-transparent px-2.5 text-[13px] tabular-nums shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40" />
              <div className="flex gap-1">
                {DAYS.map((d, n) => {
                  const on = a.days?.includes(n);
                  return (
                    <Tip key={n} label={DAY_NAMES[n]}>
                      <button aria-pressed={on} onClick={() => change({ days: on ? a.days!.filter((x) => x !== n) : [...(a.days || []), n] })}
                        className={cn('size-7 rounded-md border text-[11px] font-medium', on ? 'border-primary/30 bg-primary/15 text-primary' : 'bg-card text-muted-foreground hover:bg-accent')}>{d}</button>
                    </Tip>
                  );
                })}
              </div>
              <span className="text-xs text-muted-foreground">24-hour times, separated by commas</span>
            </div>
          </>
        )}
        <div className="pt-0.5 text-muted-foreground">May read</div>
        <div className="flex flex-wrap gap-1.5">
          {a.reads.map((r) => <Badge key={r}>{r}</Badge>)}
          {a.tools?.length ? <Tip label={<span className="font-mono text-[11px] break-all">{a.tools.map((t) => t.replace('mcp__claude_ai_', '')).join(', ')}</span>}><Badge tone="primary"><Lock /> {a.tools.length} read-only connector tool{a.tools.length === 1 ? '' : 's'}</Badge></Tip> : null}
        </div>
        {a.instructions !== undefined && (
          <>
            <div className="pt-1.5 text-muted-foreground">Your instructions</div>
            <div>
              <Textarea rows={text ? Math.min(8, text.split('\n').length + 1) : 2} value={text} onChange={(e) => setText(e.target.value)}
                placeholder={`Extra rules for ${a.name}, in your words. For example: ${a.id === 'mail' ? 'ignore anything from my HOA unless money is due.' : a.id === 'coach' ? 'no training talk on Sundays.' : a.id === 'money' ? 'always list subscriptions over $20.' : 'keep it to three lines.'}`} />
              {text !== (a.instructions || '') && (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={() => change({ instructions: text })}>Save instructions</Button>
                  <Button size="sm" variant="ghost" onClick={() => setText(a.instructions || '')}>Cancel</Button>
                </div>
              )}
            </div>
          </>
        )}
        {a.id === 'coach' && (
          <>
            <div className="pt-1.5 text-muted-foreground">Messages</div>
            <div className="flex flex-wrap items-center gap-2">
              <Select aria-label="Coach mode" value={coach.live ? 'live' : coach.held ? 'held' : 'trial'}
                onChange={(e) => act(api.post('/api/life/coach', { live: e.target.value === 'live' ? true : e.target.value === 'held' ? false : null }), 'Saved', ctx.refresh)}>
                <option value="trial">Trial: console only, goes live after {coach.need} clean days</option>
                <option value="live">Live: send me its messages</option>
                <option value="held">Console only, never message me</option>
              </Select>
              <span className="text-xs text-muted-foreground">A clean day: every message was ready within 15 minutes of its time.</span>
            </div>
          </>
        )}
      </div>
      <div className="flex items-center gap-3 border-t bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {a.running ? 'Running now…' : a.last ? <>Last run {stamp(a.last.at)}: <span className={cn(!a.last.ok && 'text-destructive')}>{a.last.ok ? a.last.did : `failed, ${a.last.did}`}</span></> : a.id === 'planner' ? 'Runs with the morning plan.' : a.id === 'deadlines' ? 'Checks with every 5-minute pass.' : 'Has not run yet.'}
        </span>
        {a.changed && <Button size="xs" variant="ghost" onClick={() => change(null, `${a.name} is back to how it came`)}><RotateCcw /> Reset</Button>}
        {a.runnable && <Button size="xs" variant="secondary" disabled={a.running || !a.enabled} onClick={() => act(api.post('/api/life/run', { id: a.id }), `${a.name} started`, ctx.refresh)}><Play /> Run now</Button>}
        {a.id === 'planner' && <Button size="xs" variant="secondary" onClick={() => act(api.post('/api/plan/now'), 'Planning', ctx.refresh)}><Play /> Plan now</Button>}
      </div>
    </div>
  );
}

function Agents({ ctx }: { ctx: Ctx }) {
  return (
    <>
      {ctx.data.agents.map((a) => <AgentCard key={a.id} a={a} ctx={ctx} />)}
      <p className="text-xs leading-[1.6] text-muted-foreground">
        The chief and the project agents are set under Models and limits. No agent here can send mail, pay, trade or post: the ones that read your accounts
        get read-only tools, and the one that reads mail gets no tools at all.
      </p>
    </>
  );
}

const ACCESS: Record<string, { tone: 'ok' | 'bad' | 'warn'; text: string }> = {
  allowed: { tone: 'ok', text: 'Allowed' }, denied: { tone: 'bad', text: 'Denied' }, 'not-asked': { tone: 'warn', text: 'Not asked yet' },
  'write-only': { tone: 'warn', text: 'Can add but not read' }, 'mail-closed': { tone: 'warn', text: 'Mail is not open' },
};

function Privacy({ ctx }: { ctx: Ctx }) {
  const { access = {}, mail, helper } = ctx.data;
  const off = (ctx.data.values['privacy.mailAccountsOff'] as string[]) || [];
  const row = (k: 'calendar' | 'reminders' | 'mail', label: string) => {
    const a = ACCESS[access[k] || ''] || { tone: 'warn' as const, text: access.error ? 'Helper not reachable' : 'Unknown' };
    return <Line key={k} label={label}><Badge tone={a.tone}>{a.tone === 'ok' && <Check />}{a.text}</Badge></Line>;
  };
  const needs = !helper || ['calendar', 'reminders', 'mail'].some((k) => access[k as 'mail'] !== 'allowed');
  return (
    <>
      <Rows ctx={ctx} title="Mail" keys={['privacy.mail', 'privacy.mailText', 'privacy.mailArchive', 'mail.skipSenders']} />
      {mail && mail.length > 0 && (
        <Card title="Mail accounts">
          {mail.map((m) => (
            <Line key={m.name} label={m.name} help={`${m.inbox < 0 ? 'No inbox found' : `${m.inbox.toLocaleString()} in the inbox`}${m.archive >= 0 ? `, ${m.archive.toLocaleString()} filed` : ''}`}>
              <Switch aria-label={`Read ${m.name}`} checked={!off.includes(m.name)} onCheckedChange={(v) => ctx.set('privacy.mailAccountsOff', v ? off.filter((x) => x !== m.name) : [...off, m.name])} />
            </Line>
          ))}
        </Card>
      )}
      <Rows ctx={ctx} title="Calendar, reminders and money" keys={['privacy.calendar', 'privacy.reminders', 'privacy.money', 'money.sources']} />
      <Rows ctx={ctx} title="Notes in your vault" keys={['privacy.finance', 'privacy.career', 'privacy.contracts', 'privacy.immigration', 'privacy.health']} />
      <p className="-mt-3 mb-5 text-xs text-muted-foreground">Your Identity folder and encrypted notes are never read, whatever is set here. The chief follows a change here after its next restart; Marshal tells you when one is needed.</p>
      <Card title="Access on this Mac" action={needs ? <Button size="xs" onClick={() => act(api.post('/api/settings/grant'), 'Updated', ctx.refresh)}>Ask macOS for access</Button> : undefined}>
        {row('calendar', 'Calendar')}{row('reminders', 'Reminders')}{row('mail', 'Mail')}
        <div className="px-4 py-2.5 text-xs leading-[1.5] text-muted-foreground">
          Marshal reaches these through its own small app, Marshal Helper, so macOS shows you exactly what was allowed. To take access back: System Settings &gt; Privacy &amp; Security.
        </div>
      </Card>
      <Card title="Keep and delete">
        {(() => { const s = ctx.data.schema.find((x) => x.key === 'privacy.keepDays')!; return <Line label={s.label} help={s.help}><Control s={s} ctx={ctx} /><span className="text-xs text-muted-foreground">days</span></Line>; })()}
        {([['mail', 'What was found in mail'], ['money', 'The money report and its items'], ['career', 'The career report and its items'], ['coach', 'Coach messages and the evening log'],
          ['questions', 'Questions and your answers'], ['activity', 'The activity log']] as const).map(([what, label]) => (
          <Line key={what} label={label}><Confirm label="Delete" onConfirm={() => act(api.post('/api/settings/delete', { what }), 'Deleted', ctx.refresh)} /></Line>
        ))}
        <Line tone="bad" label="Everything the life agents know" help="Items, reports, coach messages, the log, answers and the activity log. Settings, projects and your calendar stay. Marshal keeps only message and item ids, so it does not find the same things again.">
          <Confirm label="Delete all" onConfirm={() => act(api.post('/api/settings/delete', { what: 'all' }), 'Deleted', ctx.refresh)} />
        </Line>
      </Card>
      <div className="flex gap-2.5 surface px-4 py-3 text-xs leading-[1.6] text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" />
        <div>
          Everything is stored on this Mac, in Marshal's own folder. Text goes to Claude only when an agent needs it for its job, through your own Claude sign-in.
          Sign-in codes, password resets and security alerts are dropped before any model sees them.
        </div>
      </div>
    </>
  );
}

const GROUPS = [['core', 'Marshal'], ['apple', 'Apple: Calendar, Reminders and Mail'], ['claude', "Claude's connectors"], ['providers', "Other companies' models"], ['optional', 'Optional']] as const;

function Connections() {
  const [data, setData] = React.useState<{ list: Connection[]; at: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(async (fresh = false) => {
    setBusy(true);
    try {
      setData(await api.get<{ list: Connection[]; at: string }>(`/api/connections${fresh ? '?fresh=1' : ''}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }, []);
  React.useEffect(() => { void load(); }, [load]);
  const bad = data?.list.filter((c) => c.ok === false).length ?? 0;
  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">
          {!data ? (error ? `Cannot check: ${error}` : 'Checking…') : bad ? `${bad} to fix. Each line says how.` : 'Everything Marshal uses is connected.'}
        </p>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => load(true)}><RotateCcw /> {busy ? 'Checking…' : 'Check again'}</Button>
      </div>
      {data && GROUPS.map(([g, title]) => {
        const xs = data.list.filter((c) => c.group === g);
        return xs.length ? (
          <Card key={g} title={title}>
            {xs.map((c) => (
              <Line key={c.id} tone={c.ok === false ? 'bad' : undefined} help={c.ok === true ? c.detail : `${c.detail}. ${c.fix || ''}`}
                label={<span className="flex items-center gap-2"><Dot tone={c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'neutral'} />{c.name}</span>} />
            ))}
          </Card>
        ) : null;
      })}
      <p className="text-xs text-muted-foreground">The same check in Terminal: marshal doctor.</p>
    </>
  );
}

function Notifications({ ctx }: { ctx: Ctx }) {
  return (
    <>
      <Rows ctx={ctx} title="Where" keys={['notify.telegram', 'notify.macos']} />
      <Rows ctx={ctx} title="What" keys={['notify.needs', 'notify.mode', 'notify.digestAt', 'notify.plan', 'notify.evening', 'notify.coach', 'notify.private']} />
      <Rows ctx={ctx} title="Quiet hours" keys={['quiet.on', 'quiet.from', 'quiet.to']} />
    </>
  );
}

// Other companies' models: whether each key is in the Keychain, the Terminal line that adds one, and a check that asks the
// provider for its models (it costs nothing). Keys never pass through the console.
function ProviderRow({ p }: { p: Provider }) {
  const [copied, setCopied] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const check = async () => {
    setBusy(true);
    await act(providerModels(p.id, true), (m) => `${p.name} answered with ${m.length} model${m.length === 1 ? '' : 's'}`);
    setBusy(false);
  };
  return (
    <Line label={<span className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: modelColor(p.id) }} />{p.name}
      {p.connected ? <Badge tone="ok"><KeyRound /> Key in Keychain</Badge> : <Badge>No key</Badge>}</span>}
      help={p.connected ? 'Ready. Pick its models for the Planner, Mail or Career under Agents, or for quick jobs below.'
        : <>Get a key on <a className="text-primary hover:underline" href={p.keys} target="_blank" rel="noreferrer">{p.keys.replace(/^https:\/\//, '')}</a>, then run the command in Terminal and paste the key when macOS asks.</>}>
      {!p.connected && (
        <Tip label={p.addKey}>
          <Button size="xs" variant="secondary" onClick={() => { navigator.clipboard.writeText(p.addKey).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }}>
            {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy Terminal command'}
          </Button>
        </Tip>
      )}
      {p.connected && <Button size="xs" variant="secondary" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check'}</Button>}
      <a href={p.keys} target="_blank" rel="noreferrer" aria-label={`${p.name} keys page`} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><ExternalLink className="size-3.5" /></a>
    </Line>
  );
}

// A subscription: whether the company's own tool is installed and signed in, the Terminal line that does the next step,
// and the jobs it can do. The sign-in stays with the tool; the console never sees it.
const JOBS_SAID: Record<string, string> = { planner: 'the Planner', mail: 'Mail', career: 'Career', quick: 'quick jobs' };
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
function PlanRow({ p }: { p: Subscription }) {
  const [copied, setCopied] = React.useState(false);
  const block = planBlock(p, p.jobs[0] || 'none');
  // The line to copy: the install, or the sign-in, without the words around it.
  const next = !p.offered ? '' : !p.installed ? (p.install.startsWith('npm ') ? p.install : '') : !p.signedIn ? p.login.replace(/ \(.*\)$/, '') : '';
  const jobs = listed(p.jobs.map((j) => JOBS_SAID[j] || j));
  const help = !p.offered ? `${p.why}.`
    : !p.installed ? `Install ${p.tool} in Terminal (${p.install}), then sign in: ${p.login}. Then it can do ${jobs}.`
      : !p.signedIn ? `Sign in in Terminal: ${p.login}${p.note ? `. It is ${p.note}` : ''}.`
        : `Ready on your ${p.name} plan for ${jobs}.${p.why ? ` ${p.why}.` : ''}`;
  return (
    <Line label={<span className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: modelColor(p.id) }} />{p.name} sign-in
      {!p.offered ? <Badge>Not offered yet</Badge> : block === '' ? <Badge tone="ok"><Check /> Signed in</Badge> : <Badge>{p.installed ? 'Not signed in' : 'Not installed'}</Badge>}</span>}
      help={help}>
      {next && (
        <Tip label={next}>
          <Button size="xs" variant="secondary" onClick={() => { navigator.clipboard.writeText(next).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }}>
            {copied ? <Check /> : <Copy />} {copied ? 'Copied' : p.installed ? 'Copy sign-in command' : 'Copy install command'}
          </Button>
        </Tip>
      )}
    </Line>
  );
}

function Models({ ctx }: { ctx: Ctx }) {
  const kinds = keysOf(ctx, 'models').filter((k) => k.startsWith('kinds.'));
  const on = [...ctx.providers.filter((p) => p.connected).map((p) => `${PROVIDER_LABEL[p.id] || p.name} (key)`),
    ...ctx.plans.filter((p) => p.offered && p.installed && p.signedIn).map((p) => `${p.name} (sign-in)`)];
  return (
    <>
      <Rows ctx={ctx} title="Which model does what in projects" keys={kinds} />
      <Rows ctx={ctx} title="Limits" keys={['caps.fable', 'caps.opus', 'maxParallelRuns', 'autoCaps.perProject', 'autoCaps.total']} />
      <Rows ctx={ctx} title="Sign-in" keys={keysOf(ctx, 'models').filter((k) => k.startsWith('auth.'))} />
      {(ctx.providers.length > 0 || ctx.plans.length > 0) && (
        <Card title="Other companies' models">
          {COMPANIES.map(({ company, key, plan }) => {
            const k = ctx.providers.find((p) => p.id === key);
            const s = ctx.plans.find((p) => p.id === plan);
            return <React.Fragment key={company}>{k && <ProviderRow p={k} />}{s && <PlanRow p={s} />}</React.Fragment>;
          })}
          <div className="space-y-2 bg-raised px-4 py-3 text-xs leading-[1.6] text-muted-foreground">
            <p>
              The Planner, Mail, Career and quick jobs can use these; they work without tools. Coach, Money and Balances read your
              connectors, and project agents run in Claude Code, so they stay on Claude. What an agent reads goes to the company whose
              model you pick: for Mail, that is the text of your new mail.
            </p>
            <p>
              Each company has two ways in: an API key, billed per call, or your subscription, through the company's own tool that you
              install and sign in to in Terminal (Marshal never sees that sign-in). A subscription has its own daily or 5-hour limits
              and runs under its company's terms. When a model does not answer or a limit runs out, Claude does that job. People you
              share Marshal with use your sign-ins too, so keep what they start on Claude or a key.
              {on.length ? ` Ready now: ${on.join(', ')}.` : ''}
            </p>
          </div>
        </Card>
      )}
      <Rows ctx={ctx} title="Quick jobs and the local model" keys={['cheap', 'local.enabled', 'local.model']} />
      <p className="text-xs leading-[1.6] text-muted-foreground">The chief itself runs on Opus. The life agents (mail, coach, money, career, planner) pick their model under Agents.</p>
    </>
  );
}

function Projects({ ctx, state }: { ctx: Ctx; state: State }) {
  return (
    <>
      <Rows ctx={ctx} keys={['autoMerge', 'pipeline.rounds']} />
      <Card title="Per project">
        {state.projects.filter((p) => p.kind === 'code').map((p) => (
          <Line key={p.id} label={p.name} help={p.locked ? 'Always waits for your merge. This cannot be switched on.' : p.active ? undefined : 'Parked'}>
            {p.locked ? <Badge><Lock /> You merge</Badge> : <Badge tone={p.autoMerge ? 'ok' : 'neutral'}>{p.autoMerge ? 'Auto-merge on' : 'You merge'}</Badge>}
            {p.autopilot && <Badge tone="primary">Autopilot</Badge>}
          </Line>
        ))}
        <div className="px-4 py-2.5 text-xs text-muted-foreground">
          Change these on the <button className="text-primary hover:underline" onClick={() => navigate('/projects')}>Projects page</button>.
        </div>
      </Card>
    </>
  );
}

function Display({ ctx }: { ctx: Ctx }) {
  return (
    <>
      <Rows ctx={ctx} title="Look" keys={['display.theme', 'display.density', 'display.text']} />
      <Rows ctx={ctx} title="When someone can see your screen" keys={['display.hideAmounts', 'display.hidePrivate']} />
    </>
  );
}

// ---------- sharing ----------

const AREAS_TO_GIVE = AREA_ORDER.filter((a) => a !== 'system');
const HOUSEHOLD = ['work', 'home', 'money', 'calendar'];
const PRIVATE = ['mail', 'career', 'health', 'coach'];
const ROLES = [
  { value: 'manager', label: 'Can act: answer, approve, merge, add' },
  { value: 'viewer', label: 'Looks only' },
  { value: 'owner', label: 'Owner: everything (your own phone)' },
];
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 60 ? `${Math.max(m, 1)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

function AreaPicks({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {AREAS_TO_GIVE.map((a) => {
        const on = value.includes(a);
        return (
          <button key={a} type="button" disabled={disabled} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== a) : [...value, a])}
            className={cn('inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12px] disabled:opacity-50', on ? 'border-foreground/30 bg-foreground text-background' : 'bg-card text-muted-foreground hover:text-foreground')}>
            {on && <Check className="size-3" />}{AREA_LABEL[a]}{PRIVATE.includes(a) && <Lock className="size-3 opacity-70" />}
          </button>
        );
      })}
    </div>
  );
}

function LinkBox({ name, token, data, onClose }: { name: string; token: string; data: People; onClose: () => void }) {
  const urls = data.addresses.map((a) => ({ kind: a.kind, named: a.named, url: `http://${a.address}:${data.port}/join#${token}` }));
  const fallback = data.addresses.some((a) => a.named);
  return (
    <div className="mb-5 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-[12.5px]">
      <div className="mb-1 font-medium">A sign-in link for {name}</div>
      <div className="mb-2 text-xs text-muted-foreground">One of these, once, within 24 hours: the first one keeps working when the router changes this Mac's address. Send it yourself, by Messages; Marshal never sends it. Open it in Safari on the phone that should stay signed in (a Home Screen icon has its own sign-in).</div>
      {urls.length === 0 && <div className="text-xs text-destructive">This Mac has no home Wi-Fi or Tailscale address right now.</div>}
      {urls.map((u) => (
        <div key={u.url} className="mb-1.5 flex items-center gap-2">
          <Badge>{u.kind === 'tailnet' ? 'Anywhere (Tailscale)' : u.named || !fallback ? 'Home Wi-Fi' : 'Home Wi-Fi, if the name does not open'}</Badge>
          <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5 text-[11.5px]">{u.url}</code>
          <Button size="xs" variant="secondary" onClick={() => act(navigator.clipboard.writeText(u.url), 'Copied')}><Copy /> Copy</Button>
        </div>
      ))}
      <Button size="xs" variant="ghost" onClick={onClose}>Done</Button>
    </div>
  );
}

function PersonRow({ p, refresh, onLink }: { p: Person; refresh: () => void; onLink: (name: string, token: string) => void }) {
  const update = (change: Partial<Person>) => act(api.post('/api/people/update', { id: p.id, ...change }), 'Saved', refresh);
  return (
    <div className="border-b px-4 py-3 last:border-b-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{p.name}</div>
          <div className="text-xs text-muted-foreground">{p.devices.length ? `${p.devices.length} device${p.devices.length > 1 ? 's' : ''} signed in` : p.invited ? 'Link sent, not opened yet' : 'Not signed in'}</div>
        </div>
        <Select aria-label={`What ${p.name} can do`} value={p.role} onChange={(e) => update({ role: e.target.value as Person['role'] })}>
          {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </Select>
        <Button size="xs" variant="secondary" onClick={async () => {
          const r = await act(api.post<{ token: string }>('/api/people/invite', { id: p.id }), undefined, refresh);
          if (r) onLink(p.name, r.token);
        }}>New link</Button>
        <Confirm label="Remove" armed="Click again to remove" onConfirm={() => act(api.post('/api/people/remove', { id: p.id }), `${p.name} can no longer open Marshal`, refresh)} />
      </div>
      {p.role !== 'owner' && <div className="mt-2.5"><AreaPicks value={p.areas} onChange={(areas) => update({ areas })} /></div>}
      {p.devices.length > 0 && (
        <div className="mt-2.5 space-y-1">
          {p.devices.map((d) => (
            <div key={d.id} className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="flex-1">{d.device || 'Browser'} · signed in {stamp(d.createdAt)} · last seen {ago(d.lastAt)}</span>
              <Button size="xs" variant="ghost" onClick={() => act(api.post('/api/people/signout', { session: d.id }), 'Signed out', refresh)}>Sign out</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Sharing({ ctx }: { ctx: Ctx }) {
  const { data, refresh } = usePoll<People>('/api/people', 10000);
  const [name, setName] = React.useState('');
  const [role, setRole] = React.useState('manager');
  const [areas, setAreas] = React.useState<string[]>(HOUSEHOLD);
  const [link, setLink] = React.useState<{ name: string; token: string } | null>(null);
  const on = ctx.data.values['share.on'] === true;
  const tail = data?.addresses.find((a) => a.kind === 'tailnet');
  const home = data?.addresses.find((a) => a.kind === 'home');
  const add = async () => {
    const r = await act(api.post<{ token: string }>('/api/people/invite', { name, role, areas }), undefined, refresh);
    if (r) { setLink({ name, token: r.token }); setName(''); }
  };
  return (
    <>
      <Rows ctx={ctx} title="Open Marshal to other devices" keys={['share.on']} />
      {on && data && (
        <Card title="From where">
          <Line label="Home Wi-Fi" help={!data.home.set ? 'Not chosen yet. Click while you are at home: only devices on that Wi-Fi can open Marshal, never a café or office network.'
            : data.home.here ? `This Wi-Fi is home. Devices on it open Marshal at http://${home?.address ?? 'this Mac'}:${data.port}.` : 'You are on another network now, so Marshal is closed to it.'}>
            {data.home.set && data.home.here ? <Badge tone="ok"><Check /> Home</Badge>
              : data.home.set ? <Confirm label="Make this Wi-Fi home instead" armed="Click again: this Wi-Fi is home" tone="default" onConfirm={() => act(api.post('/api/people/home'), 'This Wi-Fi is home', refresh)} />
              : <Button size="xs" variant="secondary" onClick={() => act(api.post('/api/people/home'), 'This Wi-Fi is home', refresh)}>This Wi-Fi is home</Button>}
          </Line>
          <Line label="Anywhere, with Tailscale" help={tail ? `This Mac is on your tailnet at ${tail.address}. Your devices open Marshal at http://${tail.address}:${data.port} from anywhere; nobody else can reach it.`
            : 'Install Tailscale on this Mac and on your phone and sign in to both with the same account. Marshal then opens from anywhere, on your own devices only.'}>
            {tail ? <Badge tone="ok"><Check /> On</Badge> : <Badge>Not installed</Badge>}
          </Line>
          <div className="px-4 py-2.5 text-xs leading-[1.5] text-muted-foreground">
            The first time, macOS may ask whether node may accept incoming connections. Click Allow yourself, or nothing outside this Mac can reach Marshal.
          </div>
        </Card>
      )}
      {link && data && <LinkBox name={link.name} token={link.token} data={data} onClose={() => setLink(null)} />}
      <Card title="People">
        {!data ? <div className="px-4 py-6 text-center text-xs text-muted-foreground">Loading…</div>
          : data.people.length === 0 ? <div className="px-4 py-6 text-center text-xs text-muted-foreground">Only you, on this Mac.</div>
          : data.people.map((p) => <PersonRow key={p.id} p={p} refresh={refresh} onLink={(n, t) => setLink({ name: n, token: t })} />)}
      </Card>
      <Card title="Add someone">
        <div className="space-y-3 px-4 py-3.5">
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name"
              className="h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
            <Select aria-label="What they can do" value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
          </div>
          {role !== 'owner' && (
            <div>
              <div className="mb-1.5 text-xs text-muted-foreground">What they see. Household is preselected; the ones with a lock are yours unless you add them.</div>
              <AreaPicks value={areas} onChange={setAreas} />
            </div>
          )}
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={!name.trim() || (role !== 'owner' && !areas.length)} onClick={add}>Make a sign-in link</Button>
            {!on && <span className="text-xs text-muted-foreground">Turn on "Open Marshal to other devices" above for the link to work.</span>}
          </div>
        </div>
      </Card>
      <div className="flex gap-2.5 surface px-4 py-3 text-xs leading-[1.6] text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" />
        <div>
          The chief, Settings, Sharing and Marshal's own alerts stay yours. Projects marked locked in your project list merge only by an owner. Every answer, approval and merge is
          kept with the name of who made it, in your vault's Projects/Marshal/decisions.md. No passwords exist: a link signs in one device, and you can sign it out here.
          <span className="mt-1 flex flex-wrap gap-1">{HOUSEHOLD.map((a) => <Tag key={a} area={a} />)}</span>
        </div>
      </div>
    </>
  );
}

function ActivityLog() {
  const { data } = usePoll<{ list: ActivityRow[] }>('/api/activity', 10000);
  const list = data?.list || [];
  const total = list.reduce((s, a) => s + (a.cost || 0), 0);
  return (
    <>
      <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
        <span>{list.length} entries, newest first</span>
        <Tip label="What these calls would cost at API prices. On your Claude subscription they count against your usage instead."><span className="amount tabular-nums">About ${total.toFixed(2)} at API prices</span></Tip>
      </div>
      <div className="overflow-hidden surface">
        <div className="flex h-9 items-center gap-3 border-b bg-muted/40 px-4 text-[11px] font-medium text-muted-foreground">
          <span className="w-[120px]">When</span><span className="w-[80px]">Agent</span><span className="w-[60px]">Model</span><span className="flex-1">What it did, and what it read</span><span className="w-[60px] text-right">Cost</span>
        </div>
        {list.length === 0 && <div className="px-4 py-8 text-center text-xs text-muted-foreground">Nothing yet.</div>}
        {list.map((a, n) => (
          <div key={n} className="flex min-h-9 items-baseline gap-3 border-b px-4 py-1.5 text-xs last:border-b-0">
            <span className="w-[120px] shrink-0 text-muted-foreground tabular-nums">{stamp(a.at)}</span>
            <span className="w-[80px] shrink-0 font-medium capitalize">{a.agent}</span>
            <span title={modelId(a.model) || undefined} className="w-[60px] shrink-0 truncate text-muted-foreground">{modelLabel(a.model)}</span>
            <span className="min-w-0 flex-1">
              <span className={cn(a.did === 'failed' && 'text-destructive')}>{a.did}{a.error ? `: ${a.error}` : ''}</span>
              {a.read?.length ? <span className="text-muted-foreground"> · read {a.read.join(', ')}</span> : null}
            </span>
            <span className="amount w-[60px] shrink-0 text-right text-muted-foreground tabular-nums">{a.cost ? `$${a.cost.toFixed(a.cost < 0.1 ? 3 : 2)}` : ''}</span>
          </div>
        ))}
      </div>
    </>
  );
}

// ---------- page ----------

export function SettingsPage({ state, refresh: refreshState }: { state: State; refresh: () => void }) {
  const path = usePath();
  const id = SECTIONS.find((s) => path === `/settings/${s.id}`)?.id || 'general';
  const section = SECTIONS.find((s) => s.id === id)!;
  const { data, error, refresh: reload } = usePoll<SettingsData>('/api/settings', 8000);
  const prov = useProviders();
  const [local, setLocal] = React.useState<Record<string, unknown>>({});
  const refresh = () => { reload(); refreshState(); prov.refresh(); };
  const set = async (key: string, value: unknown) => {
    setLocal((l) => ({ ...l, [key]: value }));
    await act(api.post('/api/settings', { key, value }), undefined, refresh);
    setLocal((l) => { const n = { ...l }; delete n[key]; return n; });
  };
  const ctx: Ctx | null = data ? { data: { ...data, values: { ...data.values, ...local } }, set, refresh, providers: prov.data?.providers ?? [], plans: prov.data?.plans ?? [] } : null;
  const warn = data && (!data.helper || data.access?.error || ['calendar', 'reminders', 'mail'].some((k) => data.access?.[k as 'mail'] !== 'allowed'));
  return (
    <>
      <PageHeader title="Settings" sub={section.sub}>
        {state.paused && <Badge tone="warn"><Pause /> Paused</Badge>}
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav aria-label="Settings sections" className="scrollbar-thin flex shrink-0 gap-1 overflow-x-auto border-b p-2 md:block md:w-[220px] md:space-y-0.5 md:overflow-y-auto md:border-r md:border-b-0 md:p-3">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`/settings/${s.id}`} onClick={(e) => { e.preventDefault(); navigate(`/settings/${s.id}`); }}
              className={cn('flex h-9 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-[13px] whitespace-nowrap md:h-8', s.id === id ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground')}>
              <s.icon className="size-4" /><span className="flex-1">{s.label}</span>
              {s.id === 'privacy' && warn ? <TriangleAlert className="size-3.5 text-warn" /> : null}
            </a>
          ))}
        </nav>
        <div className="scrollbar-thin min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[820px] px-4 pt-5 pb-10 md:px-8 md:pt-6">
            {!ctx ? <div className="py-20 text-center text-muted-foreground">{error ? `Cannot load: ${error}` : 'Loading…'}</div>
              : id === 'general' ? <General ctx={ctx} />
              : id === 'agents' ? <Agents ctx={ctx} />
              : id === 'privacy' ? <Privacy ctx={ctx} />
              : id === 'connections' ? <Connections />
              : id === 'notifications' ? <Notifications ctx={ctx} />
              : id === 'calendar' ? <Rows ctx={ctx} keys={keysOf(ctx, 'calendar')} />
              : id === 'models' ? <Models ctx={ctx} />
              : id === 'projects' ? <Projects ctx={ctx} state={state} />
              : id === 'sharing' ? <Sharing ctx={ctx} />
              : id === 'display' ? <Display ctx={ctx} />
              : <ActivityLog />}
          </div>
        </div>
      </div>
    </>
  );
}
