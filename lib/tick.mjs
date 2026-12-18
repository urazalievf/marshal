import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { statSync, writeFileSync, unlinkSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths } from './paths.mjs';
import { readJson, writeJson, updateJson } from './store.mjs';
import { loadProjects, findProject } from './registry.mjs';
import { loadModels } from './router.mjs';
import { canAutoDispatch, dispatch, isStuck, nextBatchInstruction, zoneDay } from './dispatch.mjs';
import { openPRs, mergedSince, prView, mergePr, openIssues } from './github.mjs';
import { ciStatus } from './ci.mjs';
import { weeklyUsage } from './usage.mjs';
import { liveSessions, removeSession } from './agents.mjs';
import { readInbox, parseInbox, markInInbox } from './inbox.mjs';
import { triage, localUp } from './triage.mjs';
import { notify, formatMessage, telegramTarget } from './notify.mjs';
import { publish } from './publish.mjs';
import { removeRunWorktree } from './git.mjs';
import { scanLeftovers, removeWorktree, tidyWaiting, size as kbSize } from './cleanup.mjs';
import { autoApprove, ceoDue, loadPlan, mergePlan, planMessage, planWaiting, settlePlan, startQueued } from './plan.mjs';
import { answerInstruction, asksOf, dueAnswers, isSettled, loadSettled, markSent, markTried, normalizeAsks, pickForHim } from './asks.mjs';
import { fit, oneLine, size } from './short.mjs';
import { runCeo } from './ceo.mjs';
import { pipelineStep, pipelineWaiting, ciWords } from './pipeline.mjs';
import { addWatch, ciCause, ciWaiting, loadCi, saveCi, settle, watchStep } from './cicd.mjs';
import { localById, localFor, requestLocal, startNext } from './localci.mjs';
import { recordDay } from './insights.mjs';
import { moneyHistory, moneyStaleAlert } from './money.mjs';
import { keepMerge, keepMerged } from './merge.mjs';
import { eveningDue, eveningReport, saveReport, CONSOLE_URL } from './report.mjs';
import { chiefStatus } from './chief.mjs';
import { agent, get, isQuiet, paused } from './settings.mjs';
import { load as loadLife, lifeWaiting, openItems, pingList, shortItem } from './life.mjs';
import { lifeContext } from './specialists.mjs';
import { day as localDay, addDays, clock, tz, zoneLabel } from './when.mjs';

const DAY = 86_400_000;
const FINAL = new Set(['done', 'blocked', 'failed']);
const QUIET_REFUSALS = new Set(['autopilot off', 'project is parked']);

// ---------- pure decisions ----------

export function reconcileRuns(runs, live, readResult, now) {
  if (!live) return { runs, finished: [] };
  const finished = [];
  const out = runs.map((r) => {
    const late = r.status === 'ended' && now - new Date(r.endedAt) < 7 * DAY;
    if (r.status !== 'running' && !late) return r;
    const res = readResult(r.id);
    if (res && res.status) {
      const done = { ...r, status: FINAL.has(res.status) ? res.status : 'done', prUrl: res.pr_url || null,
        waitingOn: normalizeAsks(res.waiting_on), ...(res.status === 'nothing' ? { nothing: true } : {}),
        ...(res.headline ? { headline: oneLine(res.headline, 80) } : {}),
        summary: String(res.summary || '').slice(0, 400), endedAt: now.toISOString(),
        ...(res.verdict ? { verdict: String(res.verdict) } : {}),
        ...(Array.isArray(res.findings) ? { findings: res.findings.slice(0, 10).map((f) => String(f).slice(0, 300)) } : {}),
        ...(res.safe ? { safe: String(res.safe).slice(0, 300) } : {}) };
      finished.push(done);
      return done;
    }
    if (late) return r;
    const s = live.find((x) => x.bgId && x.bgId === r.bgId);
    if (!s || s.state === 'done') {
      const ended = { ...r, status: 'ended', endedAt: now.toISOString() };
      finished.push(ended);
      return ended;
    }
    return r;
  });
  return { runs: out, finished };
}

export const mergeOpenPrs = (prev, fresh, failedRepos) =>
  [...prev.filter((p) => failedRepos.includes(p.repo)), ...fresh];

// Check and fix runs report through the pipeline; PRs in the pipeline show as its items, not as raw PRs.
const PIPELINE_KINDS = new Set(['check', 'fix']);

export function computeWaiting({ openPrs, runs, inboxLeft, alerts, now, pipelines = [], projects = [], settled = [] }) {
  const w = [];
  const name = (id) => findProject(projects, id)?.name || id;
  const limit = size(110);
  const piped = new Set(pipelines.map((e) => e.pr));
  for (const pr of openPrs) {
    if (pr.draft || piped.has(pr.url)) continue;
    const project = projects.find((p) => p.repo && p.repo === pr.repo);
    // Opened by a run that is still going: Marshal reviews it next, so it is not his yet.
    if (project && pr.createdAt && runs.some((r) => r.project === project.id && r.status === 'running' && pr.createdAt >= r.startedAt)) continue;
    w.push({ key: `pr:${pr.url}`, kind: 'pr', batch: true, project: project?.id || pr.repo.split('/')[1],
      text: fit(`${project?.name || pr.repo.split('/')[1]} #${pr.number}: ${oneLine(pr.title, size(70))}`, limit), more: `Your own pull request. Marshal does not review it. Checks: ${pr.checks}`, url: pr.url });
  }
  w.push(...pipelineWaiting(pipelines, projects));
  // A newer run in the same project restates what is still blocked; older lists are dropped.
  const newestAsk = new Map();
  for (const r of runs) {
    if (r.acked || !r.endedAt || !r.waitingOn?.length || PIPELINE_KINDS.has(r.kind)) continue;
    if (!newestAsk.has(r.project) || r.endedAt > newestAsk.get(r.project).endedAt) newestAsk.set(r.project, r);
  }
  for (const r of runs) {
    if (PIPELINE_KINDS.has(r.kind)) continue;
    if (!r.acked && isStuck(r, now)) {
      w.push({ key: `run:${r.id}:stuck`, project: r.project,
        kind: 'run', text: fit(`${name(r.project)}: an agent is still going after 6 hours`, limit), more: `${r.kind}: ${r.instruction}\nSee it with: claude attach ${r.bgId}`, url: null });
      continue;
    }
    if (r.acked || !r.endedAt || now - new Date(r.endedAt) > 3 * DAY) continue;
    if ((r.status === 'blocked' || r.status === 'done') && r.waitingOn?.length) {
      if (newestAsk.get(r.project)?.id !== r.id) continue;
      asksOf(r).forEach((a, i) => {
        // The pipeline owns the merge of a PR it tracks; the run's own "merge it" ask would be a second, early one.
        if ((piped.has(r.prUrl) && /\bmerg/i.test(`${a.ask} ${a.more || ''}`)) || isSettled(r, a, settled)) return;
        w.push({ key: `run:${r.id}:${i}`, kind: a.kind, project: r.project, text: fit(`${name(r.project)}: ${a.ask}`, limit), url: a.url || r.prUrl || null,
          ...(a.more ? { more: a.more } : {}), ...(a.options ? { options: a.options, recommend: a.recommend } : {}), ...(a.kind === 'fyi' ? { batch: true } : {}) });
      });
    } else if (r.status === 'failed') {
      w.push({ key: `run:${r.id}`, project: r.project, kind: 'run', text: fit(`${name(r.project)}: an agent failed. ${oneLine(r.summary || r.instruction, 70)}`, limit),
        more: `${r.kind}: ${r.instruction}\n${r.summary || ''}`, url: r.prUrl || null });
    } else if (r.status === 'ended') {
      w.push({ key: `run:${r.id}`, project: r.project,
        kind: 'run', text: fit(`${name(r.project)}: an agent stopped without a report`, limit), more: `${r.kind}: ${r.instruction}\nSee it with: claude attach ${r.bgId}`, url: null });
    }
  }
  for (const l of inboxLeft) w.push({ key: `inbox:${l.text}`, project: null, kind: 'inbox', text: fit(`Inbox: ${l.text}`, limit), more: `${l.text}\n${l.reason}`, url: null });
  for (const a of alerts) w.push({ project: null, url: null, ...a });
  return w;
}

// Which items ping now. Urgent ones at once; the rest together, once a day at the hour he set (or each at once, if he
// prefers that). The evening report covers what comes later in the day.
export function duePings(waiting, state, now) {
  const fresh = waiting.filter((w) => !w.batch && !(state.notified || []).includes(w.key));
  const all = get('notify.mode') === 'now';
  const digest = !all && state.digestDay !== zoneDay(now) && clock(now) >= get('notify.digestAt');
  return { keys: fresh.filter((w) => all || digest || w.urgent).map((w) => w.key), digest };
}

export const newKeys = (waiting, notified) => waiting.map((x) => x.key).filter((k) => !notified.includes(k));

// Items that were due a ping but did not get one stay un-notified, so a later tick pings them. An item that only waits
// in the list (batch) is not marked either: when it becomes urgent, it still has its ping to come.
export const settleNotified = (waiting, fresh, pinged) =>
  waiting.filter((x) => !x.batch).map((x) => x.key).filter((k) => (Array.isArray(pinged) ? pinged.includes(k) : pinged) || !fresh.includes(k));

// The evening report told him about these, if it reached him.
export const toldByReport = (notified, waiting, reached) =>
  (reached ? [...new Set([...notified, ...waiting.filter((w) => !w.batch).map((w) => w.key)])] : notified);

// The chief needs him: it asks something, has been on an unknown screen for 10 minutes, or a message does not reach it.
// A question still open after 30 minutes pings once more (a new key), since everything he sends waits behind it.
export function chiefAlerts(chief, state, now) {
  const late = (since, min = 10) => Boolean(since) && now - new Date(since) > min * 60_000;
  if (chief.up && chief.state === 'unknown') state.chiefUnknownSince ||= now.toISOString();
  else delete state.chiefUnknownSince;
  if (chief.up && chief.state === 'dialog') state.chiefDialogSince ||= now.toISOString();
  else delete state.chiefDialogSince;
  const alert = (key, text) => [{ key: `alert:${key}`, url: CONSOLE_URL, urgent: true, text }];
  if (!chief.up) return [];
  if (chief.state === 'dialog') {
    const asks = chief.asks || chief.sessionId;
    return late(state.chiefDialogSince, 30)
      ? alert(`chief-ok-again:${asks}`, 'The chief still waits for your OK, 30 minutes now, and holds your messages. Answer in the Claude app or the console')
      : alert(`chief-ok:${asks}`, 'The chief waits for your OK. Answer in the Claude app or the console');
  }
  if (late(state.chiefUnknownSince)) return alert(`chief:${chief.sessionId || 'start'}`, 'The chief is stuck on a screen Marshal does not know. Open it in Terminal from the console');
  if (['ready', 'draft'].includes(chief.state) && late(chief.queuedSince)) return alert(`chief-msg:${chief.queuedSince}`, 'Your message does not reach the chief: other words stand in its input. Open it in Terminal from the console');
  return [];
}

// The board goes to a Google Sheet, so nothing from the life side is on it. A skipped batch or finished worktrees are news
// for the console only:
// A voice assistant can read the board's top rows out loud.
const forBoard = (waiting) => waiting.filter((w) => !/^(life|ask|skip|tidy):/.test(w.key || ''));
export const boardKeys = (waiting) => forBoard(waiting).map((w) => w.key).join('|');

// Runs written by another process during a tick (marshal send, marshal ack) survive the tick's write.
export function mergeRuns(disk, mine) {
  const byId = new Map(disk.map((r) => [r.id, r]));
  const ids = new Set(mine.map((r) => r.id));
  return [...mine.map((r) => {
    const d = byId.get(r.id);
    if (d?.status === 'stopped') return { ...r, ...d };
    return d?.acked && !r.acked ? { ...r, acked: true, ...(d.ackedAt ? { ackedAt: d.ackedAt } : {}) } : r;
  }),
    ...disk.filter((r) => !ids.has(r.id))];
}

// A triage call that failed (network, sign-in) is retried; only 3 failures in a row become a board item.
export const needsTriage = (entry) => !entry || Boolean(entry.failed && (entry.tries || 0) < 3);
export function failedTriage(prev, text, now) {
  const tries = (prev?.tries || 0) + 1;
  return { at: now.toISOString(), failed: true, tries,
    left: tries >= 3 ? { text, reason: 'could not sort it after 3 tries; edit the line to retry' } : null };
}

export const nextErrorTicks = (prev, errors) => (errors.length ? (prev || 0) + 1 : 0);
export const blindAlert = (ticks, errors) =>
  ticks >= 3 ? { key: 'alert:blind', urgent: true, text: fit(`Marshal had problems on ${ticks} checks in a row: ${errors[0]}`, size(110)), more: errors.join('\n') } : null;

// Publish when the waiting list changed, any change every 10 minutes, and a heartbeat every 30 minutes.
export function shouldPublish({ hash, state, waitingKeys, now }) {
  const age = state.boardAt ? now - new Date(state.boardAt) : Infinity;
  if (age > 30 * 60_000) return true;
  return hash !== state.boardHash && (waitingKeys !== (state.boardWaitingKeys || '') || age > 10 * 60_000);
}

// Obsidian saves while he types; a line is read only once the note has been quiet for 90 seconds.
export const inboxSettled = (mtimeMs, now) => now - mtimeMs >= 90_000;

// Autopilot alerts stay on the list for the rest of the local day.
export function keepDayAlerts(prev, fresh, now) {
  const day = zoneDay(now);
  const keys = new Set(fresh.map((a) => a.key));
  return [...prev.filter((a) => a.day === day && !keys.has(a.key)), ...fresh.map((a) => ({ ...a, day }))];
}

export function weekRunCounts(runs, now) {
  const c = { fable: 0, sonnet: 0, opus: 0, haiku: 0 };
  for (const r of runs) if (now - new Date(r.startedAt) < 7 * DAY && r.model in c) c[r.model] += 1;
  return c;
}

// An autopilot batch that ended without a pull request, by the status it reported ("nothing", or "blocked" or "done"
// with no PR): there was nothing it could build without him. Its words are never read for this.
export const foundNothing = (r) => Boolean(r.auto && r.kind === 'build' && !r.prUrl && ['done', 'blocked'].includes(r.status));

// The mark a finished autopilot batch leaves in its project: when it found nothing, and which of his issues were open
// then (null when GitHub did not answer). A later batch with a pull request removes it. Only autopilot's own batches
// set or remove it: what he sends, approves or answers looked at one thing, not at every issue.
export function markBatch(marks, r, issues, now) {
  if (!r.auto || r.kind !== 'build') return marks;
  const { [r.project]: _, ...rest } = marks;
  if (!foundNothing(r)) return r.prUrl ? rest : marks;
  return { ...rest, [r.project]: { run: r.id, at: now.toISOString(), issues: issues ? issues.map((i) => i.number) : null } };
}

// Before 0.7.1 the mark lived on the run itself.
export function marksFromRuns(runs) {
  const last = new Map();
  for (const r of runs) {
    if (!r.endedAt || !(foundNothing(r) || (r.auto && r.kind === 'build' && r.prUrl))) continue;
    if (!last.has(r.project) || r.endedAt > last.get(r.project).endedAt) last.set(r.project, r);
  }
  return Object.fromEntries([...last].filter(([, r]) => foundNothing(r))
    .map(([id, r]) => [id, { run: r.id, at: r.endedAt, issues: r.seenIssues || null }]));
}

// When he cleared something an agent in the project waited on him for: answered, done or dropped it (not a pick Marshal took
// for him), or cleared that run from his list.
export const clearedAt = (id, runs, settled) => [
  ...settled.filter((s) => s.project === id && !s.auto).map((s) => s.at),
  ...runs.filter((r) => r.project === id && r.ackedAt && (r.waitingOn?.length || r.status === 'blocked')).map((r) => r.ackedAt)];

// Why autopilot leaves a project alone after a merge, or null to start the batch. He has no open issues there, or the last
// batch found nothing and since then he has not opened, reopened, edited, renamed, labeled or commented on one of his
// issues, nor cleared anything an agent there waited on him for. `issues` (number and when he last touched it) is null
// when GitHub did not answer, and then the batch starts.
export function nothingNew(mark, issues, cleared = []) {
  if (!issues) return null;
  if (!issues.length) return 'no open issues';
  if (!mark) return null;
  const after = (t) => Boolean(t) && Date.parse(t) > Date.parse(mark.at);
  if (issues.some((i) => (mark.issues && !mark.issues.includes(i.number)) || after(i.touchedAt))) return null;
  if (cleared.some(after)) return null;
  return 'waiting on you';
}

// The console's one line for a batch autopilot skipped. Never a ping, never on the board.
export function skipLine({ project, pr, why, mark }, now) {
  const restart = 'It starts again when you open, reopen, edit or comment on one of your issues, or answer something an agent here asked. What you send or approve always runs.';
  return {
    key: `skip:${project.id}:${zoneDay(now)}`, project: project.id, kind: 'fyi', batch: true,
    text: `${project.name}: ${why === 'no open issues' ? 'no open issues' : 'waiting on you'}, nothing to build`,
    more: why === 'no open issues'
      ? `After ${pr.url} merged, Marshal did not start the next batch: you have no open issues here. Open one to give it work.`
      : `After ${pr.url} merged, Marshal did not start the next batch: the last one (${zoneTime(new Date(mark.at))}) found every open issue you filed waiting on you. ${restart}`,
    url: project.repo ? `https://github.com/${project.repo}/issues` : pr.url,
  };
}

const TRANSIENT = 'a run is already running';

// A merge refused only because a run is still going is held and retried for 24 hours. A merge where there is nothing new
// to build is skipped (see nothingNew).
export function decideAutopilot({ merged, seenMerged, held = [], projects, runs, caps, ci, weekRuns, now, marks = {},
  issuesOf = () => null, clearedOf = () => [] }) {
  const latest = new Map();
  const stillHeld = held.filter((h) => now - new Date(h.mergedAt) < DAY);
  for (const m of [...merged.filter((x) => !seenMerged.includes(x.url)), ...stillHeld]) {
    const project = projects.find((p) => p.repo === m.repo);
    if (!project) continue;
    const prev = latest.get(project.id);
    if (!prev || m.mergedAt > prev.pr.mergedAt) latest.set(project.id, { project, pr: m });
  }
  const start = [];
  const skipped = [];
  const refused = [];
  let counted = runs;
  for (const { project, pr } of latest.values()) {
    const v = canAutoDispatch(project, { runs: counted, caps, ci, weekRuns, now });
    const why = v.ok ? nothingNew(marks[project.id], issuesOf(project), clearedOf(project.id)) : null;
    if (why) skipped.push({ project, pr, why, mark: marks[project.id] || null });
    else if (v.ok) {
      start.push({ project, pr });
      counted = [...counted, { project: project.id, auto: true, startedAt: now.toISOString(), status: 'running' }];
    } else refused.push({ project, pr, reason: v.reason });
  }
  return { start, skipped, refused: refused.filter((r) => r.reason !== TRANSIENT),
    held: refused.filter((r) => r.reason === TRANSIENT).map((r) => ({ url: r.pr.url, repo: r.pr.repo, mergedAt: r.pr.mergedAt })) };
}

export const zoneTime = (d) =>
  `${new Intl.DateTimeFormat('en-US', { timeZone: tz(), month: 'short', day: 'numeric', hour: 'numeric',
    minute: '2-digit' }).format(d)} ${zoneLabel(d)}`;

export function boardModel({ projects, runs, waiting, usage, ci, auth, now }) {
  const running = runs.filter((r) => r.status === 'running');
  return {
    generatedAt: now.toISOString(),
    generatedAtText: zoneTime(now),
    waiting: forBoard(waiting).map(({ key, project, text, url }) => ({ key, project, text, url: url || null })),
    running: running.map((r) => ({ id: r.id, project: r.project, kind: r.kind, model: r.model, instruction: r.instruction,
      since: zoneTime(new Date(r.startedAt)) })),
    recent: runs.filter((r) => r.endedAt).slice(-10).reverse()
      .map((r) => ({ id: r.id, project: r.project, kind: r.kind, status: r.status, summary: r.summary || '',
        prUrl: r.prUrl || null, ended: zoneTime(new Date(r.endedAt)) })),
    projects: projects.map((p) => ({ id: p.id, name: p.name, active: p.active, autopilot: p.autopilot,
      running: running.filter((r) => r.project === p.id).length,
      repoUrl: p.repo ? `https://github.com/${p.repo}` : null })),
    usage: Object.fromEntries(Object.entries(usage || {}).filter(([k]) => k !== 'other')
      .map(([k, v]) => [k, Math.round(v.output / 1000)])),
    ci: ci ? { projected: ci.projected, over75: ci.over75 } : null,
    loginExpires: auth?.loginExpiresAt ? zoneTime(new Date(auth.loginExpiresAt)) : null,
  };
}

// Seen merges are always recorded; the time mark moves only when every repo answered, so an outage
// never hides a merge from autopilot.
export function advanceMergeCheck(state, mergedUrls, failedRepos, now) {
  state.seenMerged = [...mergedUrls].slice(-300);
  if (!failedRepos.length) state.lastMergeCheck = now.toISOString();
}

export const hashOf = (board) => {
  const { generatedAt, generatedAtText, ...rest } = board;
  return createHash('sha1').update(JSON.stringify(rest)).digest('hex');
};

// The CEO lines up the day once, from the morning plan time, at most 3 tries; the numbered plan is pinged once.
export async function ceoStep({ now, state, cfg, run = async (o) => runCeo({ ...o, life: await lifeContext(now) }), ping = notify, log = () => {},
  wantTelegram = cfg?.notify?.telegram !== false && Boolean(telegramTarget()) }) {
  if (!agent('planner').enabled) return null;
  const day = zoneDay(now);
  const tries = state.ceoTries?.day === day ? state.ceoTries.n : 0;
  if (!ceoDue(now, loadPlan(day), tries)) return null;
  state.ceoTries = { day, n: tries + 1 };
  let plan = mergePlan(await run({ now }));
  const alone = autoApprove(day);
  if (alone.length) plan = loadPlan(day);
  log(`CEO lined up ${plan.tasks.length} task(s)`);
  const asks = loadLife().questions.filter((q) => !q.answer);
  if (plan.tasks.some((x) => x.status === 'proposed') || asks.length || alone.length) {
    const shown = pingList(asks.map((q) => ({ key: `ask:${q.id}`, text: fit(`${q.question} My pick: ${q.options[q.recommend]}`, size(180)) })), loadLife());
    const text = [planMessage(plan, CONSOLE_URL, alone), ...(asks.length ? ['\nDecide:', ...shown.map((q) => `• ${q.text}`), 'Say "your picks" to take them all.'] : [])].join('\n');
    const sent = get('notify.plan') ? await ping(text, cfg) : ['telegram', 'off'];
    saveReport(day, { kind: 'morning', at: now.toISOString(), text });
    if (wantTelegram ? sent.includes('telegram') : sent.length > 0) state.notified = [...new Set([...(state.notified || []), `plan:${day}`])];
  }
  return plan;
}

// ---------- the loop ----------

// One tick at a time. A lock older than 30 minutes is a crashed tick's; only the owner removes its lock.
export function takeLock(file) {
  try {
    if (Date.now() - statSync(file).mtimeMs >= 30 * 60_000) unlinkSync(file);
  } catch { /* no lock */ }
  const token = `${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(file, token, { flag: 'wx' });
    return token;
  } catch {
    return null;
  }
}

export function releaseLock(file, token) {
  try {
    if (readFileSync(file, 'utf8') === token) unlinkSync(file);
  } catch { /* already gone */ }
}

function authStatus() {
  const r = spawnSync('claude', ['auth', 'status', '--json'], { encoding: 'utf8', timeout: 30_000 });
  try {
    const j = JSON.parse(r.stdout);
    return { loggedIn: j.loggedIn, loginExpiresAt: j.loginExpiresAt || null };
  } catch {
    return null;
  }
}

export async function tick({ dryRun = false, log = () => {} } = {}) {
  const p = paths();
  mkdirSync(p.home, { recursive: true });
  const lock = takeLock(p.lock);
  if (!lock) return { skipped: 'another tick is running' };
  try {
    const now = new Date();
    const projects = loadProjects();
    const models = loadModels();
    const cfg = readJson(p.config, {});
    const state = readJson(p.state, { seenMerged: [], notified: [], openPrs: [], inboxSeen: {} });
    let runs = readJson(p.runs, []);
    const errors = [];

    // 1. Runs: read results, retire finished background sessions, clean merged worktrees.
    const live = liveSessions();
    if (!live) errors.push('could not read claude agents');
    const rec = reconcileRuns(runs, live, (id) => readJson(join(p.results, `${id}.json`), null), now);
    runs = rec.runs;
    if (!dryRun) for (const r of rec.finished) if (r.status !== 'ended' && r.bgId) removeSession(r.bgId);
    // An autopilot batch that found nothing: remember which of his issues were open, so the next merge waits for him.
    let marks = state.nothingToBuild ?? marksFromRuns(runs);
    if (!dryRun) {
      for (const r of rec.finished) {
        if (!r.auto || r.kind !== 'build') continue;
        const repo = foundNothing(r) && findProject(projects, r.project)?.repo;
        if (foundNothing(r)) runs.find((x) => x.id === r.id).nothing = true;
        marks = markBatch(marks, r, repo ? openIssues(repo) : null, now);
      }
      state.nothingToBuild = marks;
    }
    if (!dryRun) for (const d of [zoneDay(new Date(now - DAY)), zoneDay(now)]) {
      try { settlePlan(d, runs); } catch (e) { errors.push(`plan: ${String(e.message || e).slice(0, 160)}`); }
    }

    // 2. GitHub: open PRs (keep last known on failure) and merges since the last look.
    const code = projects.filter((x) => x.active && x.kind === 'code' && x.repo);
    const fresh = [];
    const failed = [];
    let merged = [];
    const since = new Date((state.lastMergeCheck ? new Date(state.lastMergeCheck) : now) - 3_600_000).toISOString();
    for (const proj of code) {
      try {
        fresh.push(...openPRs(proj.repo));
        merged.push(...mergedSince(proj.repo, since));
      } catch (e) {
        failed.push(proj.repo);
        errors.push(e.message.slice(0, 160));
      }
    }
    const openPrs = mergeOpenPrs(state.openPrs || [], fresh, failed);
    const mergedUrls = new Set([...(state.seenMerged || []), ...merged.map((m) => m.url)]);
    if (!dryRun) keepMerged(merged, state.seenMerged || [], readJson(p.pipelines, []));
    // 2b. CI after merges: each merged PR's commit is watched until its runs on GitHub finish (step 4c). The first look
    // also takes the last three days.
    let ci = loadCi();
    if (!dryRun && get('ci.watch')) {
      const toWatch = [...merged];
      if (!ci.started) {
        for (const proj of code) try { toWatch.push(...mergedSince(proj.repo, new Date(now - 3 * 86_400_000).toISOString())); } catch { /* next time */ }
        ci.started = now.toISOString();
      }
      ci.watch = addWatch(ci.watch, toWatch, projects, now);
    }
    for (const r of runs) {
      if (dryRun || r.cleaned || !FINAL.has(r.status)) continue;
      const proj = findProject(projects, r.project);
      if (!proj || proj.kind !== 'code') continue;
      const prMerged = Boolean(r.prUrl && mergedUrls.has(r.prUrl));
      if (prMerged || (!r.prUrl && r.status === 'done')) {
        const res = removeRunWorktree(proj.path, r.id, { prMerged });
        if (res === 'removed' || res === 'none') r.cleaned = true;
      }
    }

    // 3. Budgets: CI hourly, sign-in hourly, usage every tick (incremental).
    if (!state.ci || now - new Date(state.ci.at) > 3_600_000) {
      const ci = ciStatus(models.ciProjectedLimit);
      if (ci) state.ci = { ...ci, at: now.toISOString() };
    }
    if (!state.auth || now - new Date(state.auth.at) > 3_600_000) {
      const a = authStatus();
      if (a) state.auth = { ...a, at: now.toISOString() };
    }
    const usage = weeklyUsage(new Date(now - 7 * DAY));
    const weekRuns = weekRunCounts(runs, now);
    // 3b. One number a day for the console's trend lines: projected CI minutes, net worth and this month's spending.
    if (!dryRun) {
      try {
        const m = moneyHistory(now);
        writeJson(p.history, recordDay(readJson(p.history, {}), now, { ciProjected: state.ci?.projected, netWorth: m.netWorth, spent: m.spent }));
      } catch (e) {
        errors.push(`history: ${String(e.message || e).slice(0, 160)}`);
      }
    }
    const alerts = [];
    const off = paused();
    if (off) alerts.push({ key: 'alert:paused', text: 'Marshal is paused: no agent starts until you turn it back on in Settings', batch: true });
    if (state.ci?.over75) alerts.push({ key: 'alert:ci', text: `CI minutes heading to ${state.ci.projected} this month; autopilot paused`, urgent: true });
    if (state.auth && !state.auth.loggedIn) alerts.push({ key: 'alert:login', text: 'Claude is signed out, so nothing runs. In Terminal: claude, then /login', urgent: true });
    else if (state.auth?.loginExpiresAt && new Date(state.auth.loginExpiresAt) - now < 3 * DAY)
      alerts.push({ key: `alert:login:${state.auth.loginExpiresAt.slice(0, 10)}${new Date(state.auth.loginExpiresAt) - now < DAY ? ':last' : ''}`, urgent: true,
        text: `Claude login ends ${zoneTime(new Date(state.auth.loginExpiresAt))}. In Terminal: claude, then /login` });

    // 4. Autopilot: a fresh merge starts the next batch, within caps.
    if (state.lastMergeCheck && !off) {
      const settled = loadSettled();
      const d = decideAutopilot({ merged, seenMerged: state.seenMerged || [], held: state.heldMerges || [], projects,
        runs, caps: models, ci: state.ci, weekRuns, now, marks, issuesOf: (x) => openIssues(x.repo),
        clearedOf: (id) => clearedAt(id, runs, settled) });
      if (!dryRun) state.heldMerges = d.held;
      for (const s of d.start) {
        if (dryRun) { log(`would start next batch in ${s.project.name} after ${s.pr.url}`); continue; }
        const run = dispatch(s.project, 'build', nextBatchInstruction(s.pr.url), { auto: true, weekRuns, now });
        runs.push(run);
        log(`${run.status === 'running' ? 'started' : 'could not start'} ${run.id} in ${s.project.name}`);
      }
      for (const s of d.skipped) log(`${s.project.name}: next batch skipped after ${s.pr.url} (${s.why}, nothing to build)`);
      const held = d.refused.filter((r) => !QUIET_REFUSALS.has(r.reason)).map((r) => ({
        key: `alert:cap:${r.project.id}:${zoneDay(now)}`,
        batch: true, text: `${r.project.name}: next batch held back (${r.reason})`, more: `After ${r.pr.url} was merged.`, url: r.pr.url }));
      // A batch that started takes back the day's skip line in its project.
      const begun = (a) => d.start.some((s) => a.key.startsWith(`skip:${s.project.id}:`));
      state.autoAlerts = keepDayAlerts((state.autoAlerts || []).filter((a) => !begun(a)), [...held, ...d.skipped.map((s) => skipLine(s, now))], now);
    }
    for (const { day, ...a } of keepDayAlerts(state.autoAlerts || [], [], now)) alerts.push(a);
    // Paused: merges stay unseen, so autopilot picks them up after the pause.
    if (!off) advanceMergeCheck(state, mergedUrls, failed, now);

    // 4b. Pipeline: every new build PR gets a review, fixes, and a merge where auto-merge is on.
    if (!state.pipelineSince) state.pipelineSince = now.toISOString();
    let pipelines = readJson(p.pipelines, []);
    if (!dryRun && !off) {
      try {
        const pr = pipelineStep({ entries: pipelines, runs, openPrs, projects, cfg, models, ci: state.ci, weekRuns, now,
          since: state.pipelineSince, deps: { dispatch, prView, mergePr, log, ciCause: (repo, sha) => ciCause(repo, sha), localFor,
            ...(get('ci.local') ? { requestLocal: (r) => requestLocal(r, now) } : {}) } });
        pipelines = pr.entries;
        runs.push(...pr.started);
        for (const m of pr.merged) {
          log(`merged ${m.pr} (review passed, ${ciWords(m)})`);
          keepMerge({ url: m.pr, repo: m.repo, number: m.number, title: m.title }, 'Marshal (auto-merge)');
        }
      } catch (e) {
        errors.push(`pipeline: ${String(e.message || e).slice(0, 160)}`);
      }
      // What he does in the console lands while the tick runs; keep it.
      pipelines = updateJson(p.pipelines, [], (disk) => pipelines.map((e) => {
        const d = disk.find((x) => x.pr === e.pr);
        if (d && d.updatedAt > now.toISOString()) return d;
        return d?.acked ? { ...e, acked: true } : e;
      }));
    }

    // 4c. CI after merges: look at the watched commits; run on this Mac what GitHub gave no runner; settle what passed
    // here or was fixed. Then start the next local run, if one is waiting and none is going.
    if (!dryRun) {
      try {
        const looked = get('ci.watch') ? watchStep({ watch: ci.watch, failures: ci.failures, now, log }) : { watch: ci.watch, failures: ci.failures, added: [] };
        for (const f of looked.added) {
          log(`ci: ${f.workflow} ${f.cause} at ${f.repo}@${String(f.sha).slice(0, 7)} ${f.url}`);
          if (f.cause === 'no-runner' && get('ci.local')) f.local = requestLocal({ project: f.project, repo: f.repo, sha: f.sha, for: f.key }, now).id;
        }
        const s = settle(looked.failures, { localById, runs, now });
        for (const f of s.settled) log(`ci: ${f.key} settled`);
        ci = saveCi({ ...ci, watch: looked.watch, failures: s.failures }, now.toISOString());
      } catch (e) {
        errors.push(`ci: ${String(e.message || e).slice(0, 160)}`);
      }
      try {
        const id = startNext({ now });
        if (id) log(`ci: running ${id} on this Mac`);
      } catch (e) {
        errors.push(`local ci: ${String(e.message || e).slice(0, 160)}`);
      }
    }

    // 5. Inbox: sort new lines, dispatch what fits, keep the rest on the board.
    const inboxLeft = [];
    let text = null;
    try {
      text = readInbox(p.inbox);
    } catch (e) {
      errors.push(`inbox: ${e.code || e.message}`);
    }
    if (text !== null && !off) {
      const settled = inboxSettled(statSync(p.inbox).mtimeMs, now);
      const lines = parseInbox(text);
      const seen = state.inboxSeen || {};
      for (const k of Object.keys(seen)) if (!lines.some((l) => l.raw === k)) delete seen[k];
      const up = await localUp(models.local);
      let budget = 5;
      for (const line of lines) {
        const prev = seen[line.raw];
        if (!needsTriage(prev)) {
          if (prev.left) inboxLeft.push(prev.left);
          continue;
        }
        if (dryRun || !settled || budget-- <= 0) continue;
        const t = await triage(line.text, projects, models, { localUp: up });
        if (!t) {
          seen[line.raw] = failedTriage(prev, line.text, now);
          if (seen[line.raw].left) inboxLeft.push(seen[line.raw].left);
          continue;
        }
        const proj = t.project ? findProject(projects, t.project) : null;
        let left = null;
        if (!proj || t.kind === 'life') left = { text: line.text, reason: proj ? 'life item' : 'no project fits' };
        else if (!proj.active) left = { text: line.text, reason: `${proj.name} is parked` };
        else {
          const run = dispatch(proj, t.kind, t.instruction, { weekRuns, now });
          runs.push(run);
          if (run.status === 'running') markInInbox(p.inbox, line.raw, `${proj.name} · ${t.kind} · run ${run.id}`);
          else left = { text: line.text, reason: `could not start: ${run.error || 'unknown'}` };
        }
        seen[line.raw] = { at: now.toISOString(), left };
        if (left) inboxLeft.push(left);
      }
      state.inboxSeen = seen;
    }

    // 5b. The CEO's plan: line up the day, start approved tasks when there is room, ask for approval.
    if (!dryRun && !off) {
      try {
        await ceoStep({ now, state, cfg, log });
      } catch (e) {
        errors.push(`ceo: ${String(e.message || e).slice(0, 160)}`);
      }
      // What he settled since the last check goes back to its project as one run.
      try {
        for (const s of pickForHim(runs, now)) log(`picked for ${s.project}: ${s.ask} ${s.answer}`);
        for (const d of state.auth?.loggedIn === false ? [] : dueAnswers(runs, now)) {
          const project = findProject(projects, d.project);
          const going = runs.filter((r) => r.status === 'running' && !isStuck(r, now));
          if (!project?.active || going.some((r) => r.project === d.project) || going.length >= (models.maxParallelRuns || 4)) continue;
          const run = dispatch(project, 'build', answerInstruction(d.list), { weekRuns, now });
          runs.push(run);
          if (run.status === 'running') markSent(d.list);
          else if (!markTried(d.list, now)) run.acked = true; // tried again later; only the last failure is his
          log(`answers for ${project.name}: ${run.status === 'running' ? 'started' : 'could not start'} ${run.id}`);
        }
      } catch (e) {
        errors.push(`answers: ${String(e.message || e).slice(0, 160)}`);
      }
      for (const day of [zoneDay(new Date(now - DAY)), zoneDay(now)]) {
        try {
          for (const s of startQueued(day, { dispatch, readRuns: () => mergeRuns(readJson(p.runs, []), runs), now,
            max: models.maxParallelRuns || 4, weekRuns })) {
            runs.push(s.run);
            log(`plan task ${s.n}: ${s.run.status === 'running' ? 'started' : 'could not start'} ${s.run.id}`);
          }
        } catch (e) {
          errors.push(`plan: ${String(e.message || e).slice(0, 160)}`);
        }
      }
    }
    const pw = planWaiting(loadPlan(zoneDay(now)));
    if (pw) alerts.push(pw);
    const chief = chiefStatus({ now });
    alerts.push(...chiefAlerts(chief, state, now));

    const life = loadLife();
    alerts.push(...lifeWaiting(life, now));
    try {
      const ms = moneyStaleAlert(now);
      if (ms) alerts.push(ms);
    } catch (e) {
      errors.push(`money: ${String(e.message || e).slice(0, 160)}`);
    }

    // 5b. Finished worktrees, once a day: runs' go to the Trash (Settings > Projects), his own wait for one OK on Today.
    if (!dryRun && state.tidyDay !== zoneDay(now)) {
      try {
        const before = new Map(readJson(p.leftovers, []).map((x) => [x.path, x]));
        const found = scanLeftovers({ projects, runs, now });
        const gone = get('cleanup.auto') ? found.filter((x) => x.verdict === 'auto' && removeWorktree(x)) : [];
        if (gone.length) log(`moved ${gone.length} finished run worktree(s) to the Trash, ${kbSize(gone.reduce((n, x) => n + x.kb, 0))}`);
        writeJson(p.leftovers, found.filter((x) => !gone.includes(x)).map((x) => (before.get(x.path)?.dismissed ? { ...x, dismissed: true } : x)));
        state.tidyDay = zoneDay(now);
      } catch (e) { errors.push(`worktree cleanup: ${e.message}`.slice(0, 160)); }
    }

    // 6. Waiting on you: ping only new items; publish the board when it changed.
    const errorTicks = nextErrorTicks(state.errorTicks, errors);
    const blindA = blindAlert(errorTicks, errors);
    if (blindA) alerts.push(blindA);
    const waiting = [...computeWaiting({ openPrs, runs, inboxLeft, alerts, now, pipelines, projects, settled: loadSettled() }),
      ...tidyWaiting(readJson(p.leftovers, []).filter((x) => !x.dismissed)),
      ...ciWaiting(ci.failures || [], { projects, localById })];
    const fresh2 = newKeys(waiting.filter((w) => !w.batch), state.notified || []);
    const due2 = duePings(waiting, state, now);
    // With GitHub unreachable for every repo the phone is likely offline too: hold pings for a later tick.
    const blind = code.length > 0 && failed.length === code.length;
    let pinged = !get('notify.needs');
    if (due2.keys.length && !dryRun && !blind && !pinged && !isQuiet(now)) {
      const sent = await notify(formatMessage(pingList(waiting.filter((w) => due2.keys.includes(w.key)), life), cfg.boardUrl), cfg);
      const wantTelegram = cfg.notify?.telegram !== false && Boolean(telegramTarget());
      pinged = (wantTelegram ? sent.includes('telegram') : sent.length > 0) && due2.keys;
      log(`pinged ${due2.keys.length} new item(s) via ${sent.join(' and ') || 'nothing'}`);
    }
    if (!dryRun) {
      state.notified = settleNotified(waiting, fresh2, pinged);
      if (due2.digest && !isQuiet(now) && (pinged || !due2.keys.length)) state.digestDay = zoneDay(now);
    }

    // 7. The evening report: once a day from the evening report time; up to 3 tries to reach the phone.
    if (!dryRun && !blind && eveningDue(now, state, cfg)) {
      const day = zoneDay(now);
      const due = pingList(openItems(life, now).filter((i) => i.due && i.due <= addDays(localDay(now), 1))
        .map((i) => ({ key: `life:${i.id}`, text: shortItem(i, now), url: null })), life);
      const rep = eveningReport({ runs, entries: pipelines, waiting, projects, now, due,
        picked: loadSettled().filter((s) => s.auto && zoneDay(new Date(s.at)) === day) });
      const sent = get('notify.evening') ? await notify(rep.text, cfg) : ['telegram', 'off'];
      const tries = state.eveningTries?.day === day ? state.eveningTries.n + 1 : 1;
      state.eveningTries = { day, n: tries };
      const wantTelegram = cfg.notify?.telegram !== false && Boolean(telegramTarget());
      const reached = wantTelegram ? sent.includes('telegram') : sent.length > 0;
      if (reached || tries >= 3) {
        state.eveningDay = day;
        state.notified = toldByReport(state.notified, waiting, reached && get('notify.evening'));
        saveReport(day, { kind: 'evening', at: now.toISOString(), text: rep.text });
        log(`evening report sent via ${sent.join(' and ') || 'nothing'}`);
      }
    }
    const board = boardModel({ projects, runs, waiting, usage, ci: state.ci, auth: state.auth, now });
    const h = hashOf(board);
    let published = false;
    if (!dryRun && shouldPublish({ hash: h, state, waitingKeys: boardKeys(waiting), now })) {
      const res = await publish(board);
      if (res.ok) {
        Object.assign(state, { boardHash: h, boardAt: now.toISOString(), boardWaitingKeys: boardKeys(waiting) });
        published = true;
      } else errors.push(`board: ${res.reason}`);
    }
    state.openPrs = openPrs;
    state.waiting = waiting.map(({ key, project, text, url, ...x }) => ({ key, project, text, url: url || null,
      ...Object.fromEntries(['kind', 'more', 'safe', 'options', 'recommend', 'urgent', 'batch'].filter((k) => x[k] !== undefined && x[k] !== false && x[k] !== '').map((k) => [k, x[k]])) }));
    state.errors = errors;
    state.errorTicks = errorTicks;
    state.updatedAt = now.toISOString();
    if (!dryRun) {
      writeJson(p.state, state);
      updateJson(p.runs, [], (disk) => mergeRuns(disk, runs).slice(-200));
    }
    return { waiting, board, published, errors, started: runs.filter((r) => r.startedAt === now.toISOString()) };
  } finally {
    releaseLock(p.lock, lock);
  }
}
