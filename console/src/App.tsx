import { Toaster } from 'sonner';
import * as React from 'react';
import { Bot, FolderGit2, Gauge, HeartPulse, LayoutList, ListChecks, LogOut, MessageSquare, MoonStar, Network, Pause, Play, Search, Settings, Sun, Wallet } from 'lucide-react';
import { needsCount, api, setZone, usePoll, type Display, type Me, type State, type Chief as ChiefData, chiefState } from '@/lib/api';
import { MeProvider, canAct, canSee, isOwner } from '@/lib/me';
import { movedTo, usePath, navigate } from '@/lib/router';
import { cn } from '@/lib/utils';
import { TooltipProvider } from '@/components/ui/tooltip';
import { act, Dot } from '@/components/common';
import { Button } from '@/components/ui/button';
import { CommandPalette, useCommandKey, type Command } from '@/components/palette';
import { LifePage } from '@/pages/Life';
import { SettingsPage } from '@/pages/Settings';
import { ChiefPage } from '@/pages/Chief';
import { WorkPage } from '@/pages/Work';
import { AgentsPage } from '@/pages/Agents';
import { ProjectsPage } from '@/pages/Projects';
import { BudgetPage } from '@/pages/Budget';
import { TodayPage } from '@/pages/Today';
import { MoneyPage } from '@/pages/Money';
import { JoinPage } from '@/pages/Join';
import { MapPage } from '@/pages/Map';

type NavItem = { path: string; label: string; short?: string; icon: typeof Bot; show: (me: Me | null) => boolean };
const LIFE_AREAS = ['home', 'money', 'calendar', 'mail', 'career', 'health', 'coach'];
const owner = (me: Me | null) => isOwner(me);
const work = (me: Me | null) => canSee(me, 'work');
// Grouped the way he thinks about it: today first, then the work side, the life side, and Marshal itself.
const NAV: { group: string | null; items: NavItem[] }[] = [
  { group: null, items: [
    { path: '/', label: 'Today', icon: LayoutList, show: () => true },
    { path: '/chief', label: 'Chief', icon: MessageSquare, show: owner },
  ] },
  { group: 'Work', items: [
    { path: '/work', label: 'Plan and PRs', short: 'Work', icon: ListChecks, show: work },
    { path: '/map', label: 'Map', icon: Network, show: work },
    { path: '/agents', label: 'Agents', icon: Bot, show: work },
    { path: '/projects', label: 'Projects', icon: FolderGit2, show: work },
  ] },
  { group: 'Life', items: [
    { path: '/life', label: 'Life', icon: HeartPulse, show: (me) => LIFE_AREAS.some((a) => canSee(me, a)) },
    { path: '/money', label: 'Money', icon: Wallet, show: (me) => canSee(me, 'money') },
  ] },
  { group: 'Marshal', items: [
    { path: '/budget', label: 'Budget', icon: Gauge, show: owner },
    { path: '/settings', label: 'Settings', icon: Settings, show: owner },
  ] },
];
const TABS: [string, string, ((me: Me | null) => boolean)?][] = [
  ['/work/prs', 'Pull requests'], ['/work/priorities', 'Priorities', owner],
  ['/life/calendar', 'Calendar'], ['/life/coach', 'Coach', (me) => canSee(me, 'coach')],
  ['/life/checks', 'Weekly checks', (me) => canSee(me, 'money') || canSee(me, 'career')], ['/life/history', 'History'],
  ['/money/transactions', 'Transactions'], ['/money/budgets', 'Budgets'], ['/money/recurring', 'Recurring'], ['/money/accounts', 'Accounts'],
  ['/money/investments', 'Investments'], ['/money/cashflow', 'Cash flow'], ['/money/sources', 'Sources'],
];
const allowedPath = (path: string, me: Me | null) => NAV.flatMap((g) => g.items).find((i) => i.path !== '/' && path.startsWith(i.path))?.show(me) ?? true;

const isLife = (key: string) => /^(life|ask):/.test(key);

// Display settings live on the page root, so every page follows them without knowing.
function useDisplay(d: Display | undefined) {
  React.useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: light)');
    if (!d) return undefined;
    // Remembered, so the next load starts in the right theme instead of flashing the system one.
    try { localStorage.setItem('marshal-display', JSON.stringify(d)); } catch { /* private window */ }
    const theme = () => root.classList.toggle('dark', d.theme === 'dark' || (d.theme !== 'light' && !media.matches));
    theme();
    media.addEventListener('change', theme);
    root.dataset.density = d.density;
    root.dataset.text = d.text;
    root.toggleAttribute('data-hide-amounts', d.hideAmounts);
    root.toggleAttribute('data-hide-private', d.hidePrivate);
    return () => media.removeEventListener('change', theme);
  }, [d?.theme, d?.density, d?.text, d?.hideAmounts, d?.hidePrivate]);
}

function useCounts(state: State | null): Record<string, number> {
  return {
    '/': state ? needsCount(state) : 0,
    '/life': state?.waiting.filter((w) => isLife(w.key) && !w.batch).length ?? 0,
    '/work': state?.plan?.tasks.filter((t) => t.status === 'proposed').length ?? 0,
    '/agents': state?.agents.running.length ?? 0,
  };
}

const isActive = (p: string, path: string) => (p === '/' ? path === '/' : path.startsWith(p));
const go = (p: string) => (e: React.MouseEvent) => { e.preventDefault(); navigate(p); };

function Mark() {
  return (
    <svg viewBox="0 0 32 32" className="size-8 shrink-0 drop-shadow-[0_4px_12px_rgb(77_124_214/0.45)]" aria-hidden="true">
      <defs>
        <linearGradient id="mark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a63ad" />
          <stop offset="1" stopColor="#1f3c73" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#mark-fill)" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="rgb(255 255 255 / 0.18)" />
      <path d="M9 23V9l7 8 7-8v14" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

// The rail: ink in both looks, so the console has one frame whatever the page.
function Sidebar({ state, chief, onSearch }: { state: State | null; chief: ChiefData | null; onSearch: () => void }) {
  const path = usePath();
  const counts = useCounts(state);
  const s = chief?.status;
  const me = state?.me ?? null;
  const { tone: chiefTone, label } = chiefState(s);
  const link = ({ path: p, label: text, icon: Icon }: NavItem) => {
    const active = isActive(p, path);
    const n = counts[p];
    const needs = p === '/' || p === '/life';
    return (
      <a key={p} href={p} onClick={go(p)} aria-current={active ? 'page' : undefined}
        className={cn('group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors',
          active ? 'bg-white/[0.09] font-medium text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]' : 'text-ink-muted hover:bg-white/[0.05] hover:text-ink-fg')}>
        {active && <span className="absolute top-1.5 bottom-1.5 -left-2 w-[3px] rounded-r-full bg-[#8db0f5]" aria-hidden="true" />}
        <Icon className={cn('size-4 transition-colors', active ? 'text-[#a9c2f7]' : 'text-ink-faint group-hover:text-ink-muted')} />
        <span className="flex-1">{text}</span>
        {p === '/chief' && s ? <Dot tone={chiefTone} pulse={chiefTone === 'warn'} /> : null}
        {n ? (
          <span className={cn('min-w-5 rounded-full px-1.5 text-center text-[11px] leading-[18px] font-semibold tabular-nums',
            needs ? 'bg-signal text-[#1d1302]' : 'bg-white/10 text-ink-fg')}>{n}</span>
        ) : null}
      </a>
    );
  };
  return (
    <aside className="ink hidden w-[236px] shrink-0 flex-col border-r border-black/20 md:flex dark:border-white/[0.06]">
      <div className="flex h-15 items-center gap-2.5 px-4 pt-1">
        <Mark />
        <div className="min-w-0 leading-tight">
          <div className="text-[14px] font-semibold tracking-[-0.01em] text-white">Marshal</div>
          <div className="truncate text-[11.5px] text-ink-muted">{state?.owner ? `${state.owner}'s work and life` : 'Work and life'}</div>
        </div>
      </div>
      <div className="px-3 pt-1 pb-2">
        <button onClick={onSearch} className="flex h-8 w-full items-center gap-2 rounded-md bg-white/[0.06] px-2.5 text-[12.5px] text-ink-muted ring-1 ring-white/[0.07] transition-colors hover:bg-white/[0.09] hover:text-ink-fg">
          <Search className="size-3.5" /><span className="flex-1 text-left">Go to…</span>
          <kbd className="rounded bg-white/[0.08] px-1.5 text-[10.5px] text-ink-muted">⌘K</kbd>
        </button>
      </div>
      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 py-1" aria-label="Pages">
        {NAV.map(({ group, items }) => {
          const shown = items.filter((i) => i.show(me));
          if (!shown.length) return null;
          return (
            <div key={group ?? 'top'} className={cn('space-y-0.5', group && 'mt-5')}>
              {group && <div className="px-2.5 pb-1.5 text-[11.5px] font-medium text-ink-faint">{group}</div>}
              {shown.map(link)}
            </div>
          );
        })}
      </nav>
      <div className="m-3 space-y-2 rounded-lg bg-white/[0.04] p-3 text-[11.5px] text-ink-muted ring-1 ring-white/[0.06]">
        {state?.paused && <div className="flex items-center gap-2 font-medium text-signal"><Pause className="size-3" />Paused</div>}
        {isOwner(me) && (
          <div className="flex items-center gap-2">
            <Dot tone={chiefTone} pulse={chiefTone === 'warn'} />
            <span className="flex-1 text-ink-fg">{s ? `Chief ${label.toLowerCase()}` : label}</span>
          </div>
        )}
        <div>{state?.checkedAt ? `Checked ${state.checkedAt}` : 'Not checked yet'}</div>
        {state?.problems.length ? <div className="text-[#ff8f86]">{state.problems.length} problem{state.problems.length === 1 ? '' : 's'} on the last check</div> : null}
        {me && !me.here && (
          <div className="flex items-center gap-2 pt-1">
            <span className="flex-1 truncate">Signed in as {me.name}</span>
            <button aria-label="Sign out" title="Sign out of this device" className="rounded p-0.5 hover:bg-white/10 hover:text-white"
              onClick={() => act(api.post('/api/signout'), undefined, () => window.location.assign('/'))}><LogOut className="size-3.5" /></button>
          </div>
        )}
      </div>
    </aside>
  );
}

// Phones: four tabs and More, which opens the same search as ⌘K with every page in it.
function TabBar({ state, chief, onMore }: { state: State | null; chief: ChiefData | null; onMore: () => void }) {
  const path = usePath();
  const counts = useCounts(state);
  const me = state?.me ?? null;
  const all = NAV.flatMap((g) => g.items).filter((i) => i.show(me));
  const first = ['/', '/chief', '/work', '/life', '/money'].map((p) => all.find((i) => i.path === p)).filter(Boolean).slice(0, 4) as NavItem[];
  const more = !first.some((i) => isActive(i.path, path));
  const { tone } = chiefState(chief?.status);
  const tab = (key: string, label: string, Icon: typeof Bot, active: boolean, onClick: (e: React.MouseEvent) => void, n = 0, dot = false) => (
    <a key={key} href={key.startsWith('/') ? key : undefined} onClick={onClick} aria-current={active ? 'page' : undefined}
      className={cn('relative flex flex-1 flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 text-[10.5px]', active ? 'text-primary' : 'text-muted-foreground')}>
      <span className="relative">
        <Icon className="size-[22px]" strokeWidth={active ? 2.2 : 1.8} />
        {n ? <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-warn px-1 text-center text-[10px] leading-4 font-semibold text-white dark:text-[#1a1204]">{n}</span> : null}
        {dot && !n ? <span className="absolute -top-0.5 -right-1"><Dot tone={tone} /></span> : null}
      </span>
      {label}
    </a>
  );
  return (
    <nav aria-label="Pages" className="pb-safe flex shrink-0 border-t bg-card/95 backdrop-blur md:hidden">
      {first.map((i) => tab(i.path, i.short || i.label, i.icon, isActive(i.path, path), go(i.path),
        i.path === '/' || i.path === '/life' ? counts[i.path] : 0, i.path === '/chief' && tone === 'warn'))}
      {tab('more', 'More', Search, more, (e) => { e.preventDefault(); onMore(); })}
    </nav>
  );
}

function useCommands(state: State | null, refresh: () => void): Command[] {
  const me = state?.me ?? null;
  const counts = useCounts(state);
  const pages: Command[] = NAV.flatMap((g) => g.items.filter((i) => i.show(me)).map((i) => ({
    id: i.path, label: i.label, group: 'Pages', icon: i.icon, badge: counts[i.path] || undefined, run: () => navigate(i.path),
  })));
  // Each page's tabs, so "transactions" or "priorities" opens the tab itself.
  const items = NAV.flatMap((g) => g.items);
  for (const [path, label, show = () => true] of TABS) {
    const parent = items.find((i) => path.startsWith(`${i.path}/`));
    if (parent?.show(me) && show(me)) pages.push({ id: path, label: `${parent.short || parent.label}: ${label}`, group: 'Pages', icon: parent.icon, run: () => navigate(path) });
  }
  const actions: Command[] = [];
  const proposed = state?.plan?.tasks.filter((t) => t.status === 'proposed').length ?? 0;
  if (proposed && canAct(me, 'work')) {
    actions.push({ id: 'go', label: `Start today's plan (${proposed} task${proposed === 1 ? '' : 's'})`, group: 'Do', icon: Play,
      run: () => act(api.post('/api/plan/approve', { nums: 'all' }), `Started ${proposed}`, refresh) });
  }
  if (isOwner(me)) {
    actions.push({ id: 'chief', label: 'Message the chief', group: 'Do', icon: MessageSquare, run: () => navigate('/chief') });
    const dark = document.documentElement.classList.contains('dark');
    actions.push({ id: 'theme', label: dark ? 'Use the light look' : 'Use the dark look', group: 'Do', icon: dark ? Sun : MoonStar,
      run: () => act(api.post('/api/settings', { key: 'display.theme', value: dark ? 'light' : 'dark' }), undefined, refresh) });
  }
  // Pages first, so Enter right after ⌘K only ever opens a page; an action needs a word or an arrow key.
  return [...pages, ...actions];
}

export function App() {
  const path = usePath();
  React.useEffect(() => { const to = movedTo(path); if (to) navigate(to, { replace: true }); }, [path]);
  const who = usePoll<Me | { signedIn: false }>('/api/me', 60_000);
  const signedIn = who.data?.signedIn === true;
  const st = usePoll<State>(signedIn ? '/api/state' : null, 5000);
  const state = st.data;
  const me = state?.me ?? (signedIn ? who.data as Me : null);
  setZone(state?.tz);
  const chief = usePoll<ChiefData>(isOwner(me) ? '/api/chief' : null, path === '/chief' ? 2500 : 10000);
  const [palette, setPalette] = React.useState(false);
  const toggle = React.useCallback(() => setPalette((o) => !o), []);
  useCommandKey(toggle);
  const commands = useCommands(state, st.refresh);
  useDisplay(state?.display);
  if (who.data && !signedIn) return <JoinPage onIn={() => { navigate('/'); who.refresh(); }} />;
  if (!who.data && who.error) return <div className="grid min-h-dvh place-items-center text-muted-foreground">Cannot reach Marshal: {who.error}</div>;
  const page = (() => {
    if (!state) return <div className="grid flex-1 place-items-center text-muted-foreground">{st.error ? `Cannot reach Marshal: ${st.error}` : 'Loading…'}</div>;
    if (!allowedPath(path, me)) return <TodayPage state={state} refresh={st.refresh} />;
    if (path.startsWith('/chief')) return <ChiefPage state={state} chief={chief.data} refresh={() => { st.refresh(); chief.refresh(); }} />;
    if (path.startsWith('/life')) return <LifePage state={state} refresh={st.refresh} />;
    if (path.startsWith('/money')) return <MoneyPage />;
    if (path.startsWith('/settings')) return <SettingsPage state={state} refresh={st.refresh} />;
    if (path.startsWith('/work')) return <WorkPage state={state} refresh={st.refresh} />;
    if (path.startsWith('/map')) return <MapPage />;
    if (path.startsWith('/agents')) return <AgentsPage state={state} refresh={st.refresh} />;
    if (path.startsWith('/projects')) return <ProjectsPage state={state} refresh={st.refresh} />;
    if (path.startsWith('/budget')) return <BudgetPage state={state} />;
    return <TodayPage state={state} refresh={st.refresh} />;
  })();
  return (
    <MeProvider value={me}>
    <TooltipProvider>
      <div className="app-root flex flex-col overflow-hidden md:flex-row">
        <Sidebar state={state} chief={chief.data} onSearch={() => setPalette(true)} />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {state?.paused && !path.startsWith('/settings') && (
            <div className="flex shrink-0 items-center gap-3 border-b border-warn/30 bg-warn/10 px-4 py-2 text-[12.5px] md:px-6">
              <Pause className="size-3.5 text-warn" />
              <span className="flex-1">Marshal is paused. No agent starts and no model is called until you resume.</span>
              {isOwner(me) && <Button size="xs" onClick={() => act(api.post('/api/settings', { key: 'general.paused', value: false }), 'Running again', st.refresh)}>Resume</Button>}
            </div>
          )}
          {page}
        </main>
        <TabBar state={state} chief={chief.data} onMore={() => setPalette(true)} />
      </div>
      <CommandPalette open={palette} onOpenChange={setPalette} commands={commands} />
      <Toaster position="top-center" theme="system" toastOptions={{ className: 'text-[13px]' }} />
    </TooltipProvider>
    </MeProvider>
  );
}
