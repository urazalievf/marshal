import { DAY, day, clock, addDays } from './when.mjs';

// What the console's diagrams and graphs draw: who works for whom, where each PR stands, and how things trend.
// Plain functions over what Marshal already keeps; the server reads the files and hands them in.

export const MODELS = ['opus', 'fable', 'sonnet', 'haiku', 'local'];
const HOUR = 3_600_000;
const zero = () => Object.fromEntries(MODELS.map((m) => [m, 0]));
// The last n calendar days in his time zone, oldest first.
const lastDays = (now, n) => Array.from({ length: n }, (_, i) => addDays(day(now), i - n + 1));
const weekdayOf = (ymd) => new Date(`${ymd}T12:00:00Z`).getUTCDay();
const round1 = (n) => Math.round(n * 10) / 10;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// When an agent runs next, as "YYYY-MM-DD HH:MM" in his zone, the way its slots are kept. Off, or with no times: null.
export function nextRun(a, now = new Date()) {
  if (!a?.enabled || !a.times?.length) return null;
  const days = a.days || [0, 1, 2, 3, 4, 5, 6];
  const times = [...a.times].sort();
  for (let i = 0; i <= 7; i += 1) {
    const d = addDays(day(now), i);
    if (!days.includes(weekdayOf(d))) continue;
    const t = times.find((x) => i > 0 || x > clock(now));
    if (t) return `${d} ${t}`;
  }
  return null;
}

export function runsByDay(runs, now = new Date(), n = 30) {
  const rows = lastDays(now, n).map((d) => ({ day: d, ...zero() }));
  const at = new Map(rows.map((r) => [r.day, r]));
  for (const r of runs) {
    const row = r.startedAt && at.get(day(new Date(r.startedAt)));
    if (row && MODELS.includes(r.model)) row[r.model] += 1;
  }
  return rows;
}

// From the usage cache (per session file, per day, per model family): output tokens per day, in thousands.
export function tokensByDay(cache, now = new Date(), n = 7) {
  const rows = lastDays(now, n).map((d) => ({ day: d, ...zero() }));
  const at = new Map(rows.map((r) => [r.day, r]));
  for (const e of Object.values(cache || {})) {
    for (const [d, fams] of Object.entries(e?.days || {})) {
      const row = at.get(d);
      if (!row) continue;
      for (const [fam, v] of Object.entries(fams)) if (MODELS.includes(fam)) row[fam] += v.output || 0;
    }
  }
  return rows.map((r) => ({ ...r, ...Object.fromEntries(MODELS.map((m) => [m, Math.round(r[m] / 1000)])) }));
}

// Calls to other companies' models, from the activity log: tokens per day per provider (input plus output, in
// thousands, one decimal) and the week's total cost per provider where the provider reports one (OpenRouter). A
// subscription (ChatGPT, Google AI, SuperGrok) has calls and tokens but no cost: the plan covers it.
export const PROVIDER_IDS = ['gemini', 'xai', 'openai', 'openrouter', 'chatgpt', 'googleai', 'supergrok'];
export function providerUsage(entries, now = new Date(), n = 7) {
  const rows = lastDays(now, n).map((d) => ({ day: d, ...Object.fromEntries(PROVIDER_IDS.map((x) => [x, 0])) }));
  const at = new Map(rows.map((r) => [r.day, r]));
  const cost = Object.fromEntries(PROVIDER_IDS.map((x) => [x, 0]));
  const calls = Object.fromEntries(PROVIDER_IDS.map((x) => [x, 0]));
  for (const e of entries || []) {
    const pr = e?.provider || String(e?.model || '').split(':')[0];
    if (!PROVIDER_IDS.includes(pr) || !String(e?.model || '').startsWith(`${pr}:`) || !e.at) continue;
    const row = at.get(day(new Date(e.at)));
    if (!row) continue;
    calls[pr] += 1;
    row[pr] += (Number(e.tokens?.input) || 0) + (Number(e.tokens?.output) || 0);
    if (Number.isFinite(e.cost)) cost[pr] += e.cost;
  }
  return {
    tokens: rows.map((r) => ({ ...r, ...Object.fromEntries(PROVIDER_IDS.map((x) => [x, Math.round(r[x] / 100) / 10])) })),
    cost: Object.fromEntries(PROVIDER_IDS.map((x) => [x, Math.round(cost[x] * 10_000) / 10_000])),
    calls,
  };
}

const STEPS = [
  ['build', 'Building'], ['review', 'In review'], ['fix', 'Fixing'], ['ci', 'Waiting on CI'], ['merge', 'To merge'],
  ['merged', 'Merged today'], ['after', 'CI after merge'], ['needs', 'Needs you'],
];
const STAGE_STEP = { 'review-due': 'review', reviewing: 'review', 'fix-due': 'fix', fixing: 'fix', ready: 'ci', waiting: 'merge', needs: 'needs' };

// Where every PR stands, step by step: what is being built, reviewed, fixed, waiting on CI or on him, merged today, and
// CI that failed after a merge.
export function pipelineFlow({ pipelines = [], runs = [], failures = [], now = new Date() }) {
  const items = Object.fromEntries(STEPS.map(([id]) => [id, []]));
  for (const r of runs) if (r.status === 'running' && r.kind === 'build') items.build.push({ project: r.project, title: r.instruction || '', url: null });
  for (const e of pipelines) {
    const item = { project: e.project, number: e.number, title: e.title || '', url: e.pr, red: e.checks === 'local', reason: e.reason || null };
    if (e.stage === 'merged') {
      if (e.mergedAt && day(new Date(e.mergedAt)) === day(now)) items.merged.push(item);
    } else if (STAGE_STEP[e.stage]) items[STAGE_STEP[e.stage]].push(item);
  }
  for (const f of failures) if (f.state === 'open') items.after.push({ project: f.project, number: f.pr?.number, title: f.pr?.title || '', url: f.url });
  return STEPS.map(([id, label]) => ({ id, label, count: items[id].length, ...(id === 'merge' ? { red: items.merge.filter((x) => x.red).length } : {}), items: items[id] }));
}

// Per code project, over what Marshal reviewed: PRs merged in each of the last 8 weeks (oldest first), and over the last
// 30 days the median hours from PR to merge, the average review rounds, and how CI passed (GitHub, this Mac, none).
export function projectStats({ pipelines = [], projects = [], now = new Date() }) {
  return projects.filter((p) => p.kind === 'code' && p.repo).map((p) => {
    const mine = pipelines.filter((e) => e.project === p.id);
    const merged = mine.filter((e) => e.stage === 'merged' && e.mergedAt);
    const perWeek = Array.from({ length: 8 }, (_, i) => {
      const hi = now - (7 - i) * 7 * DAY;
      return merged.filter((e) => { const t = new Date(e.mergedAt); return t > hi - 7 * DAY && t <= hi; }).length;
    });
    const recent = merged.filter((e) => now - new Date(e.mergedAt) <= 30 * DAY);
    const hours = recent.filter((e) => e.createdAt).map((e) => (new Date(e.mergedAt) - new Date(e.createdAt)) / HOUR);
    const rounds = recent.map((e) => e.round || 1);
    const ci = { github: 0, here: 0, none: 0 };
    for (const e of recent) ci[e.checks === 'local' ? 'here' : e.checks === 'pass' ? 'github' : 'none'] += 1;
    return { id: p.id, name: p.name, perWeek, merged30: recent.length, hoursToMerge: hours.length ? round1(median(hours)) : null,
      rounds: rounds.length ? round1(rounds.reduce((a, b) => a + b, 0) / rounds.length) : null, ci,
      open: mine.filter((e) => !['merged', 'dropped'].includes(e.stage)).length };
  });
}

const BITS = ['w', 'd', 't', 'm', 's'];
// His evening log as one row a day: the five scores (1 or 0), mood and energy (1 to 5), sleep hours; null where unknown.
export function lifeSeries(log = [], now = new Date(), n = 30) {
  const by = new Map(log.map((e) => [e.day, e]));
  return lastDays(now, n).map((d) => {
    const e = by.get(d) || {};
    const num = (k) => (Number.isFinite(e[k]) ? e[k] : null);
    return { day: d, ...Object.fromEntries([...BITS, 'mood', 'energy', 'sleep'].map((k) => [k, num(k)])) };
  });
}

// One number a day for the trends that have no history of their own (projected CI minutes, net worth, month spending).
export function recordDay(history, now = new Date(), values = {}) {
  const today = day(now);
  const keepFrom = addDays(today, -59);
  const days = Object.fromEntries(Object.entries(history?.days || {}).filter(([d]) => d >= keepFrom));
  const known = Object.fromEntries(Object.entries(values).filter(([, v]) => Number.isFinite(v)));
  days[today] = { ...(days[today] || {}), ...known };
  return { days };
}
export const historySeries = (history, now, n, key) =>
  lastDays(now, n).map((d) => ({ day: d, value: Number.isFinite(history?.days?.[d]?.[key]) ? history.days[d][key] : null }));

// Who works for whom: him, the chief he talks to, and under it the work (the morning plan and each code project with
// the agents running in it), his life (the specialist agents) and what Marshal runs on its own.
export function orgChart({ owner = '', projects = [], runs = [], pipelines = [], agents = [], slots = {}, chief = {}, models = {},
  planAt = '06:30', checkedAt = null, updatedAt = null, watching = 0, failures = 0, now = new Date() }) {
  const running = runs.filter((r) => r.status === 'running');
  const week = (id) => runs.filter((r) => r.project === id && now - new Date(r.startedAt) < 7 * DAY).length;
  const plan = { id: 'plan', label: 'Morning plan', sub: 'Lines up the day from open issues; you approve it.', model: models.plan || null,
    state: running.some((r) => r.kind === 'plan') ? 'running' : 'idle', last: null, next: nextRun({ enabled: true, times: [planAt] }, now), href: '/work' };
  const code = projects.filter((p) => p.kind === 'code');
  const projectNodes = code.map((p) => {
    const mine = pipelines.filter((e) => e.project === p.id);
    const stage = (...s) => mine.filter((e) => s.includes(e.stage)).length;
    const now_ = running.filter((r) => r.project === p.id);
    return {
      id: `project:${p.id}`, label: p.name, model: null, href: '/projects',
      state: !p.active ? 'parked' : now_.length ? 'running' : 'idle',
      running: now_.map((r) => ({ kind: r.kind, model: r.model, minutes: Math.max(0, Math.round((now - new Date(r.startedAt)) / 60_000)), what: r.instruction || '' })),
      prs: { review: stage('review-due', 'reviewing'), fix: stage('fix-due', 'fixing'), merge: stage('waiting'), red: mine.filter((e) => e.stage === 'waiting' && e.checks === 'local').length },
      week: week(p.id),
      flags: [p.locked ? 'locked' : null, p.autoMerge ? 'auto-merge' : null, p.autopilot ? 'autopilot' : null].filter(Boolean),
    };
  });
  // Busy first (running, then with PRs open), then quiet ones, then parked ones; the registry order within each.
  const rank = (n) => (n.state === 'running' ? 0 : n.state === 'parked' ? 3 : n.prs.review + n.prs.fix + n.prs.merge ? 1 : 2);
  projectNodes.sort((a, b) => rank(a) - rank(b));
  const lifeNodes = agents.map((a) => ({
    id: `agent:${a.id}`, label: a.name, sub: a.job || '', model: a.tier && a.tier !== 'none' ? a.tier : null, href: '/settings',
    state: !a.enabled ? 'off' : 'idle', last: a.enabled ? slots[a.id]?.slot || null : null, next: nextRun(a, now),
  }));
  const tickNext = checkedAt ? new Date(new Date(checkedAt).getTime() + 5 * 60_000).toISOString() : null;
  const own = [
    { id: 'tick', label: 'The 5-minute check', sub: 'Moves PRs along, starts reviews and fixes, merges where allowed.', state: 'idle', last: checkedAt, next: tickNext, href: '/' },
    { id: 'ci', label: 'CI watch', sub: `${watching} merge${watching === 1 ? '' : 's'} watched, ${failures} failed`, state: failures ? 'warn' : 'idle', href: '/' },
    { id: 'update', label: 'Self-update', sub: 'Takes merged Marshal code live, once an hour.', state: 'idle', last: updatedAt, href: '/settings' },
  ];
  return {
    you: owner,
    chief: { label: 'Chief', sub: 'The one you talk to. Hands work out and reports.', model: models.chief || 'opus', href: '/chief',
      // Waiting on his OK, listening, or at work.
      state: !chief.up ? 'off' : chief.state === 'dialog' ? 'warn' : ['ready', 'draft'].includes(chief.state) ? 'idle' : 'running' },
    branches: [
      { id: 'work', label: 'Work', nodes: [plan, ...projectNodes] },
      { id: 'life', label: 'Life', nodes: lifeNodes },
      { id: 'own', label: 'On its own', nodes: own },
    ],
  };
}
