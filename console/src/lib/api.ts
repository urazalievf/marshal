import { useCallback, useEffect, useRef, useState } from 'react';

export type Waiting = { key: string; project: string | null; text: string; url: string | null; batch?: boolean; urgent?: boolean; redCi?: boolean;
  kind?: string; more?: string; options?: string[]; recommend?: number; area: string };

// Every thing in Marshal has one area: its tag, its group, and who may see it.
export type Area = { id: string; label: string; private?: boolean };
export type Me = { signedIn: boolean; name: string; role: 'owner' | 'manager' | 'viewer'; areas: string[]; here: boolean };

export type PlanTask = {
  n: number;
  project: string;
  name: string;
  kind: string;
  title: string;
  instruction: string;
  why?: string;
  status: 'proposed' | 'queued' | 'started' | 'skipped' | string;
  issueUrl?: string;
  runId?: string;
  error?: string;
};

export type Plan = { day: string; summary?: string; tasks: PlanTask[]; model?: string } | null;

export type RunningAgent = {
  id: string; project: string; kind: string; model: string; instruction: string; minutes: number; stuck: boolean; canOpen: boolean;
};
export type RecentAgent = {
  id: string; project: string; kind: string; model: string; status: string; summary: string; prUrl: string | null;
  ended: string; acked: boolean;
};

export type Pipeline = {
  pr: string; project: string; number: number; title: string; stage: string; round: number; verdict: string | null;
  findings: string[]; safe: string; reason: string; note: string; checks: string | null; mergedBy: string | null;
  mergedAt: string | null; updated: string; acked: boolean;
};

export type ProjectRow = {
  id: string; name: string; kind: string; active: boolean; autopilot: boolean; autoMerge: boolean; repoUrl: string | null;
  locked?: boolean;
  running: number; prs: { number: number; title: string; url: string; checks: string; draft: boolean }[];
  lastRun: { status: string; kind: string; summary: string } | null;
};

export type State = {
  now: string;
  checkedAt: string | null;
  problems: string[];
  ceoRunning: boolean;
  plan: Plan;
  waiting: Waiting[];
  agents: { running: RunningAgent[]; recent: RecentAgent[] };
  pipelines: Pipeline[];
  projects: ProjectRow[];
  autoMergeOn: boolean;
  paused: boolean;
  owner: string;
  tz?: string;
  display: Display;
  areas: Area[];
  me: Me;
  budget: null | {
    weekRuns: Record<string, number>;
    caps: Record<string, number>;
    maxParallel: number;
    tokens: Record<string, number>;
    ci: { projected: number; over75: boolean } | null;
    loginExpires: string | null;
  };
};

// How many things need him now: each question or task, and the plan and the merges as one each.
export const needsCount = (s: State) => s.waiting.filter((w) => !/^(plan|merge):/.test(w.key) && (!w.batch || w.kind === 'question')).length
  + (s.plan?.tasks.some((t) => t.status === 'proposed') ? 1 : 0) + s.waiting.filter((w) => w.key.startsWith('merge:')).length;

export type ChiefMessage = { id: string; role: 'you' | 'chief' | 'activity'; via?: string; text: string; at: string | null };
export type Permission = { request_id: string; tool_name: string; description: string; input_preview: string; at: string };
export type Report = { kind: 'morning' | 'evening'; at: string; when: string; text: string };
export type Chief = {
  status: ChiefStatus;
  sessionId: string | null;
  messages: ChiefMessage[];
  permissions: Permission[];
  reports: Report[];
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'X-Marshal': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  get: <T,>(path: string) => call<T>('GET', path),
  post: <T = { ok: boolean },>(path: string, body: unknown = {}) => call<T>('POST', path, body),
  put: <T = { ok: boolean },>(path: string, body: unknown) => call<T>('PUT', path, body),
};

// Polls while the tab is visible; `refresh` fetches now (after an action). No path: nothing is fetched (not shared with this person).
export function usePoll<T>(path: string | null, ms: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const refresh = useCallback(async () => {
    // Asked for while one is under way: that answer may be from before his change, so fetch once more after it.
    if (!path) return;
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    try {
      setData(await api.get<T>(path));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; void refresh(); }
    }
  }, [path]);
  useEffect(() => {
    refresh();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, ms);
    const onVis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [refresh, ms]);
  return { data, error, refresh };
}

export const isHttp = (url: string | null | undefined): url is string => Boolean(url && /^https?:\/\//i.test(url));

export type ChiefStatus = { up: boolean; listening: boolean; state: 'off' | 'ready' | 'busy' | 'draft' | 'dialog' | 'unknown'; sessionId: string | null;
  startedAt: string | null; queued: number; stale?: boolean };

// Online: it is at its input box or working, so a message sent now arrives.
export function chiefState(s: ChiefStatus | undefined): { tone: 'neutral' | 'ok' | 'warn' | 'bad'; label: string } {
  if (!s) return { tone: 'neutral', label: 'Chief' };
  if (!s.up) return { tone: 'bad', label: 'Offline' };
  if (s.state === 'dialog') return { tone: 'warn', label: 'Waiting for your OK' };
  if (!s.listening) return { tone: 'warn', label: starting(s) ? 'Starting' : 'Stuck' };
  return { tone: 'ok', label: 'Online' };
}

export const starting = (s: ChiefStatus) => Boolean(s.startedAt && Date.now() - new Date(s.startedAt).getTime() < 90_000);

// ---------- life and settings ----------

export type Display = { theme: 'system' | 'light' | 'dark'; density: 'comfortable' | 'compact'; text: 'small' | 'normal' | 'large';
  hideAmounts: boolean; hidePrivate: boolean };
export type MailRef = { id: number; from: string; subject: string; at: string; account: string; box?: string };
export type LifeItem = {
  id: string; source: string; kind: string; title: string; why?: string; due: string | null; amount?: number | null;
  suspicious?: boolean; status: 'open' | 'done' | 'dismissed'; snooze?: string | null; createdAt: string; write?: string;
  draft?: string; mail?: MailRef; area: string;
};
export type Question = { id: string; area: string; tag: string; question: string; why: string; options: string[]; recommend: number; at: string;
  answer?: string; answeredAt?: string };
export type Decision = { at: string; what: string; choice: string; by: string; area: string; project?: string; url?: string };
export type LifeWrite = { id: string; at: string; cmd: string; title: string; kind: string; by: string; undone?: boolean };
export type LifeReport = { at: string; headline: string; lines: string[] };
export type CoachMessage = { slot: string; touch: 'orders' | 'lunch' | 'mirror'; text: string; at: string; clean: boolean };
export type LogRow = { day: string; w?: number; d?: number; t?: number; m?: number; s?: number; mood?: number; energy?: number;
  sleep?: number; meds?: string; said?: string; did?: string; gap?: string; top3?: string; at: string };
export type AgendaEvent = { id: string; title: string; start: string; end: string; allDay: boolean; calendar: string; location?: string };
export type Deadline = { id?: string; title: string; date?: string; monthly?: number; months?: number[]; lead: number; area?: string };
export type Slot = { slot?: string; at: string; ok: boolean; did: string; tries?: number };
// An open reminder from the Reminders app. priority: 0 none, 1 to 4 high, 5 medium, 6 to 9 low.
export type AppleReminder = { id: string; title: string; list: string; due: string | null; timed: boolean; priority: number };

export type Life = {
  today: string; logDay: string | null; decisions: Decision[]; items: LifeItem[]; questions: Question[]; writes: LifeWrite[]; reports: Record<string, LifeReport>;
  coach: CoachMessage[]; log: LogRow[]; agenda: AgendaEvent[]; deadlines: Deadline[]; reminders?: AppleReminder[]; remindersOn?: boolean;
  agents: Record<string, { name: string; enabled: boolean; last: Slot | null; running: boolean }>;
};

export type Setting = {
  key: string; section: string; label: string; help: string; type: 'bool' | 'number' | 'time' | 'select' | 'text' | 'list';
  def: unknown; min?: number; max?: number; options?: { value: string; label: string }[];
  // Also takes another company's model, saved as "<provider>:<model>".
  providers?: boolean;
  // Which job the model is for, when a subscription can do only some jobs (quick: inbox sorting).
  job?: string;
};
export type AgentConfig = {
  id: string; name: string; job: string; tier: string; times?: string[]; days?: number[]; reads: string[]; tools?: string[];
  instructions?: string; enabled: boolean; changed: boolean; last: Slot | null; running: boolean; runnable: boolean;
  providers?: boolean;
};
// Other companies' models (Settings > Models). No key ever reaches the console: only whether one is in the Keychain.
export type Provider = { id: string; name: string; company?: string; connected: boolean; keychain: string; addKey: string; keys: string };
// A subscription (ChatGPT, Google AI, SuperGrok) through the company's own command-line tool, signed in in Terminal. The
// console learns only whether the tool is there and signed in, never the sign-in. `jobs`: planner, mail, career, quick.
export type Subscription = {
  id: string; company: string; name: string; tool: string; installed: boolean; signedIn: boolean; note?: string;
  install: string; login: string; jobs: string[]; offered: boolean; why?: string;
};
export type Providers = { providers: Provider[]; plans?: Subscription[]; okAgents: string[]; cheap: string };
export type Access = { calendar?: string; reminders?: string; mail?: string; error?: string };
export type SettingsData = {
  schema: Setting[]; values: Record<string, unknown>; agents: AgentConfig[]; access: Access; helper: boolean;
  calendars: { events: { name: string; writable: boolean }[]; reminders: { name: string; writable: boolean }[];
    defaultCalendar: string; defaultList: string } | null;
  mail: { name: string; inbox: number; archive: number }[] | null;
  coach: { live: boolean; held: boolean; clean: number; need: number };
};
export type ActivityRow = { at: string; agent: string; model?: string; read?: string[]; did: string; cost?: number; error?: string };

// ---------- money and sharing ----------

export type MoneyKind = 'cash' | 'credit' | 'investment' | 'loan' | 'other';
export type MoneyAccount = { name: string; kind: MoneyKind; balance: number; institution?: string };
export type MoneySnapshot = {
  source: 'claude' | 'copilot' | 'csv'; at: string; asOf: string | null; netWorth: number | null; accounts: MoneyAccount[];
  month: { label: string; spent: number | null; lastMonth: number | null; categories: { name: string; spent: number }[] };
  upcoming: { name: string; amount: number | null; due: string | null }[];
  credits: { card: string; name: string; amount: number | null; expires: string | null }[];
};
// Marshal's own ledger (lib/ledger.mjs): accounts and transactions from every source, merged so nothing shows twice.
export type MoneyCategory = { id: string; label: string; group: 'spend' | 'income' | 'transfer' };
// balance is null for an account seen only in transactions; credit and loan balances are negative (owed).
export type LedgerAccount = { id: string; name: string; kind: MoneyKind; institution?: string; mask?: string; balance: number | null; limit: number | null;
  updatedAt: string; trend: { day: string; balance: number }[]; sources: string[]; hidden: boolean };
export type MoneyTxn = { id: string; date: string; name: string; raw?: string; amount: number; category: string; account: string; accountName: string;
  pending: boolean; excluded: boolean; reviewed: boolean; note?: string; recurring: string | null; sources: string[]; srcCategory?: string; userCategory: boolean };
export type MoneyOverview = { month: string; label: string; spent: number | null; lastMonthSameDay: number | null; income: number | null;
  pace: { day: number; thisMonth: number | null; lastMonth: number | null }[]; budgetTotal: number | null; netWorth: number | null;
  netWorthTrend: { day: string; value: number }[]; toReview: number; topCategories: { id: string; label: string; spent: number; budget: number | null }[];
  upcoming: { id: string; name: string; amount: number | null; due: string | null; category: string | null }[] };
export type MoneyBudget = { id: string; label: string; budget: number | null; spent: number; lastMonth: number; avg3: number | null; pace: 'under' | 'on' | 'over' | null };
export type MoneyRecurring = { id: string; name: string; category: string; amount: number; every: 'week' | '2 weeks' | 'month' | 'quarter' | 'year';
  last: string; next: string; account: string; flow: 'out' | 'in'; active: boolean; history: { date: string; amount: number }[] };
export type CashflowMonth = { month: string; label: string; income: number; spent: number; net: number };
export type MoneyHolding = { account: string; symbol: string | null; name: string; quantity: number | null; value: number; costBasis: number | null };
// copilot and claude sync; each kind of file imported is its own source, file:<format>.
export type MoneySource = { id: string; label: string; on: boolean; lastSync: string | null; accounts: number; how: string };
export type MoneyImport = { ok: boolean; format: string; source: string; added: number; updated: number; merged: number; skipped: number; accounts: number };
export type Money = { on: boolean; source: 'claude' | 'copilot' | 'csv'; sources?: MoneySource[]; syncedAt?: string | null; stale?: boolean; empty?: boolean;
  prompt?: string; categories?: MoneyCategory[]; overview?: MoneyOverview | null; budgets?: MoneyBudget[]; recurring?: MoneyRecurring[];
  cashflow?: CashflowMonth[]; accounts?: LedgerAccount[]; holdings?: MoneyHolding[]; snapshot: MoneySnapshot | null; report?: LifeReport | null; running?: boolean };
export type MoneyTxns = { list: MoneyTxn[]; months: string[]; total: number };
export type Connection = { id: string; group: 'core' | 'apple' | 'claude' | 'providers' | 'optional'; name: string; ok: boolean | null; detail: string; fix?: string; used?: boolean };

export type Device = { id: string; device: string; createdAt: string; lastAt: string };
export type Person = { id: string; name: string; role: 'owner' | 'manager' | 'viewer'; areas: string[]; createdAt: string; devices: Device[]; invited: boolean };
export type People = { people: Person[]; share: boolean; port: number; addresses: { address: string; kind: 'home' | 'tailnet'; named?: boolean }[];
  home: { set: boolean; here: boolean } };

// The owner's time zone, from the server (Settings > General, else the Mac's own); this browser's until it answers.
let ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const zone = () => ZONE;
export const setZone = (z?: string) => { if (z) ZONE = z; };
