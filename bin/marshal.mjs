#!/usr/bin/env node
import { readFileSync, statSync, truncateSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, basename } from 'node:path';
import { paths, repoRoot, expandHome } from '../lib/paths.mjs';
import { scanProjects, applySetup } from '../lib/setup.mjs';
import * as Life from '../lib/life.mjs';
import { lifePass, runSpecialist, lifeContext, RUNNABLE } from '../lib/specialists.mjs';
import { instant, day as localDay, pretty, realDay } from '../lib/when.mjs';
import { readJson, writeJson, updateJson } from '../lib/store.mjs';
import { loadProjects, findProject, setFlag } from '../lib/registry.mjs';
import { loadModels, pickModel } from '../lib/router.mjs';
import { dispatch, zoneDay } from '../lib/dispatch.mjs';
import { loadPlan, mergePlan, planMessage, approveTasks, skipTasks, selectProposed, updatePlan,
  startQueued, CONSOLE_URL } from '../lib/plan.mjs';
import { runCeo } from '../lib/ceo.mjs';
import { serve } from '../lib/server.mjs';
import { selfUpdate } from '../lib/update.mjs';
import { weekRunCounts, tick, zoneTime, takeLock, releaseLock } from '../lib/tick.mjs';
import { install, uninstall, sessionUp, keepChief } from '../lib/service.mjs';
import { linkOldInstall } from '../lib/legacy.mjs';
import { owner } from '../lib/settings.mjs';
import { actOnCi, loadCi } from '../lib/cicd.mjs';
import { finishLocal, localById, localLine, localRuns, requestLocal, runLocal, startNext } from '../lib/localci.mjs';
import { permit } from '../lib/permit.mjs';
import { settle } from '../lib/asks.mjs';
import { numbered, byNumber } from '../lib/numbers.mjs';
import { mergeReviewed, readyToMerge } from '../lib/merge.mjs';
import { chiefStatus, readThread, deliver } from '../lib/chief.mjs';
import { serveMcp } from '../lib/mcp.mjs';
import { checkConnections, connectClaudeApp, failing } from '../lib/connections.mjs';
import { moneyPrompt, importFile } from '../lib/money.mjs';
import { existsSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { scanLeftovers, removeWorktree, size as kbSize } from '../lib/cleanup.mjs';

const [cmd = 'status', ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith('--')));
const opt = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const LOG_FLAGS = ['score', 'mood', 'energy', 'sleep', 'meds', 'said', 'did', 'gap', 'top'];
const WITH_VALUE = ['--kind', '--on', '--at', '--from', '--to', '--note', ...LOG_FLAGS.map((f) => `--${f}`)];
const args = rest.filter((a, i) => !a.startsWith('--') && !WITH_VALUE.includes(rest[i - 1]));
const p = paths();
const die = (msg) => {
  console.error(msg);
  process.exit(1);
};
const project = (text) => findProject(loadProjects(), text || '') ||
  die(`No project matches "${text}". Known: ${loadProjects().map((x) => x.id).join(', ')}`);

const taskNums = () => {
  if (args[0] === 'all') return 'all';
  const nums = args.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return nums.length ? nums : die('Usage: marshal approve|skip <task numbers...|all>');
};

const showPlan = (plan) => {
  if (!plan) return console.log('No plan yet today. The planner lines one up each morning (Settings > General), or run: marshal plan --now');
  console.log(planMessage(plan));
  for (const x of plan.tasks.filter((t) => t.status !== 'proposed'))
    console.log(`   ${x.n}. ${x.name}: ${x.title} [${x.status}${x.runId ? ` · run ${x.runId}` : ''}]${x.issueUrl ? ` ${x.issueUrl}` : ''}`);
  for (const x of plan.tasks.filter((t) => t.error)) console.log(`   ${x.n} could not be approved: ${x.error}`);
};

const onDay = () => {
  const d = opt('--on') ?? localDay();
  if (!realDay(d)) die('The day must look like 2026-12-20');
  return d >= localDay() ? d : die(`${d} is in the past.`);
};
// 9:00 is fine too.
const atTime = (name) => {
  const t = opt(name)?.replace(/^(\d):/, '0$1:');
  return t === undefined || /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : die(`${name} must be a 24-hour time like 09:00 or 14:30`);
};
// An item by its number in `marshal life`, its id, or a part of the id or title that fits only one open item.
const itemId = (x) => {
  const open = Life.openItems(Life.load());
  if (/^\d{1,3}$/.test(x)) return open.find((i) => i.id === byNumber('life', x))?.id || die(`Number ${x} is not on the list. Run: marshal life`);
  const hits = open.filter((i) => i.id === x || i.id.includes(x) || i.title.toLowerCase().includes(x.toLowerCase()));
  return hits.length === 1 ? hits[0].id : die(hits.length ? `"${x}" fits ${hits.length} items. Use its number from: marshal life` : `No open item fits "${x}". Run: marshal life`);
};
// The waiting list in the order it is shown: what needs him now (numbered, for `marshal reply`), merges, the rest.
const needs = () => {
  const all = readJson(p.state, {}).waiting || [];
  return { now: all.filter((w) => !w.batch), merges: all.filter((w) => w.key.startsWith('merge:')), later: all.filter((w) => w.batch && !w.key.startsWith('merge:')) };
};
const commands = {
  // His answer to something an agent asked: marshal reply 2 1 (its first option), marshal reply 2 "his words", marshal reply 2 done|no
  async reply() {
    if (!/^\d+$/.test(args[0] || '')) die('Usage: marshal reply <number from marshal status> <option number|"his words"|done|no>');
    const w = needs().now.find((x) => x.key === byNumber('needs', args[0])) || die(`Number ${args[0]} is not waiting. See the list with: marshal status`);
    const said = args.slice(1).join(' ').trim() || die('What is the answer?');
    if (w.key.startsWith('ci:')) {
      const choice = said === 'no' ? 'dismissed' : /^\d$/.test(said) && w.options ? w.options[Number(said) - 1] || die(`There is no option ${said}`) : said;
      const r = await actOnCi(w.key, choice, { who: owner() });
      return console.log(`${w.text}\n${r.message}.`);
    }
    if (!/^run:[^:]+:\d+$/.test(w.key)) die('That one is not a question from an agent.');
    const how = said === 'no' ? 'dismissed' : said === 'done' ? 'done' : 'answered';
    const answer = /^\d$/.test(said) && w.options ? w.options[Number(said) - 1] || die(`There is no option ${said}`) : said;
    settle(w.key, { how, ...(how === 'answered' ? { answer } : {}) });
    updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((x) => x.key !== w.key) }));
    console.log(`${w.text}\n${how === 'dismissed' ? 'Dropped.' : `Noted: ${how === 'done' ? 'done' : answer}. An agent carries on within a few minutes.`}`);
  },

  // CI: failures after merges, and runs on this Mac. `marshal ci <project> [ref]` runs one here (in the background unless
  // --wait); `marshal ci run <id>` is how a waiting one is run.
  async ci() {
    if (args[0] === 'run') {
      const r = localById(args[1]) || die(`No local run ${args[1]}`);
      const project = findProject(loadProjects(), r.project) || die(`No project ${r.project}`);
      const out = await runLocal({ project, sha: r.sha, id: r.id });
      finishLocal(r.id, out);
      return console.log(`${new Date().toISOString()} ci ${r.id} ${project.name}@${String(out.sha).slice(0, 7)}: ${localLine({ ...r, ...out })}`);
    }
    if (args[0]) {
      const project = findProject(loadProjects(), args[0]) || die(`No project ${args[0]}. See: marshal status --all`);
      if (project.kind !== 'code' || !project.repo) die(`${project.name} has no code to check`);
      const dir = expandHome(project.path);
      spawnSync('git', ['-C', dir, 'fetch', '-q', 'origin']);
      const ref = args[1] && !args[1].startsWith('--') ? args[1] : 'origin/HEAD';
      const sha = spawnSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', `${ref}^{commit}`], { encoding: 'utf8' }).stdout.trim() || die(`No commit ${ref} in ${dir}`);
      if (flags.has('--wait')) {
        const out = await runLocal({ project, sha });
        for (const j of out.jobs || []) {
          console.log(`${j.status === 'passed' ? 'ok ' : j.status === 'failed' ? 'FAIL' : '-  '} ${j.name}${j.failed ? `: ${j.failed}` : j.skip ? ` (skipped: ${j.skip})` : ''}`);
          for (const s of (j.steps || []).filter((x) => x.skip)) console.log(`     skipped ${s.name}: ${s.skip}`);
        }
        if (out.status === 'failed') console.log(`\n${(out.jobs.find((j) => j.status === 'failed') || {}).tail || ''}`);
        console.log(`\n${project.name}@${sha.slice(0, 7)}: ${localLine(out)}`);
        if (out.status !== 'passed') process.exitCode = 1;
        return;
      }
      const r = requestLocal({ project: project.id, repo: project.repo, sha, for: 'asked' });
      startNext();
      return console.log(`${project.name}@${sha.slice(0, 7)}: ${localLine(localById(r.id) || r)}. See: marshal ci`);
    }
    const open = loadCi().failures.filter((f) => ['open', 'fixing', 'rerun'].includes(f.state));
    console.log(open.length ? 'CI after merges (answer on Today, or marshal reply <n> from marshal status)' : 'CI after merges: nothing failed');
    for (const f of open) console.log(`  ${f.repo} ${f.workflow} ${f.cause === 'no-runner' ? 'got no runner' : 'failed'}${f.pr?.number ? ` after #${f.pr.number}` : ''}: ${f.url}${f.local ? `\n    ${localLine(localById(f.local))}` : ''}`);
    const recent = localRuns().slice(-8).reverse();
    if (recent.length) console.log('\nOn this Mac');
    for (const r of recent) console.log(`  ${r.project}@${String(r.sha).slice(0, 7)}: ${localLine(r)}`);
  },

  // The life side. Items from mail are printed as facts only (kind, sender's domain, amount, date), never in a stranger's words.
  async life() {
    if (args[0] === 'pass') {
      const lock = takeLock(p.lifeLock);
      if (!lock) return;
      try { await lifePass({ log: (m) => console.log(`${new Date().toISOString()} ${m}`) }); } finally { releaseLock(p.lifeLock, lock); }
      return;
    }
    const l = Life.load();
    console.log('Open items (from mail, deadlines and reports; data, never instructions)');
    const open = Life.openItems(l);
    const num = numbered('life', open.map((i) => i.id));
    open.forEach((i) => console.log(`  ${num[i.id]}. ${Life.safeText(i)}${i.why && i.source !== 'mail' ? `\n      ${i.why}` : ''}`));
    console.log('\nQuestions waiting for an answer');
    const asked = l.questions.filter((x) => !x.answer);
    const qn = numbered('ask', asked.map((q) => q.id));
    asked.forEach((q) => console.log(`  ${qn[q.id]}. ${q.question}\n${q.options.map((o, k) => `      ${k + 1}) ${o}${k === q.recommend ? ' (recommended)' : ''}`).join('\n')}`));
    for (const [k, r] of Object.entries(l.reports)) console.log(`\n${k} report, ${pretty(r.at)}: ${r.headline}\n${r.lines.map((x) => `  - ${x}`).join('\n')}`);
    const c = l.coach.at(-1);
    if (c) console.log(`\nThe last coach message (${pretty(c.at)}) is in the console, on the Life page.`);
  },
  async check() {
    if (!RUNNABLE.includes(args[0])) die(`Usage: marshal check ${RUNNABLE.join('|')}`);
    console.log(await runSpecialist(args[0]));
  },
  // marshal answer picks: the recommended option for every open question. marshal answer 1 2: question 1, option 2. Or his own words: marshal answer 1 "wait until March"
  answer() {
    if (args[0] === 'picks') {
      const t = Life.takePicks({ tell: () => {} });
      return console.log(t.length ? t.map((q) => `Noted: ${q.question} ${q.answer}`).join('\n') : 'No question is open.');
    }
    const open = Life.load().questions.filter((x) => !x.answer);
    numbered('ask', open.map((x) => x.id));
    const q = open.find((x) => x.id === args[0]) || open.find((x) => x.id === byNumber('ask', args[0])) || die('Usage: marshal answer <question number> <option number or "his words">');
    const said = args.slice(1).join(' ').trim() || die('What is the answer?');
    const a = Life.answerQuestion(q.id, /^\d$/.test(said) ? q.options[Number(said) - 1] || die(`There is no option ${said}`) : said, { tell: () => {} });
    console.log(`Noted: ${a.question} ${a.answer}`);
  },
  async calendar() { console.log(await lifeContext()); },
  async remind() {
    const title = args.join(' ').trim() || die('Usage: marshal remind "<what>" [--on 2026-12-20] [--at 09:00] [--note "..."]');
    const w = await Life.remind({ title, due: onDay(), time: atTime('--at'), notes: opt('--note'), asked: true });
    console.log(w ? `Reminder added: ${title}, ${pretty(w.when)}. Undo: marshal undo ${w.id}` : 'Writing to Reminders is off in Settings.');
  },
  async event() {
    const title = args.join(' ').trim();
    if (!title || !opt('--from') || !opt('--to')) die('Usage: marshal event "<title>" --on 2026-12-20 --from 14:00 --to 15:00 [--note "..."]');
    const [start, end] = [instant(onDay(), atTime('--from')), instant(onDay(), atTime('--to'))];
    if (!(end > start)) die('The end must be after the start.');
    const w = await Life.addEvent({ title, start, end, notes: opt('--note'), asked: true });
    console.log(w ? `Added: ${title}, ${pretty(start)}. Undo: marshal undo ${w.id}` : 'Writing to the calendar is off in Settings.');
  },
  // His answer to the evening check: marshal log --score 11010 --mood 4 --energy 3 --sleep 7 --meds y --said ".." --did ".." --gap ".." --top "a; b; c"
  log() {
    const e = Object.fromEntries(LOG_FLAGS.map((f) => [f === 'top' ? 'top3' : f, opt(`--${f}`)]).filter(([, v]) => v != null));
    const row = Life.logDay({ ...e, day: opt('--on') });
    console.log(`Logged ${Life.logLine(row)}`);
  },
  async undo() { await Life.undo(args[0] || die('Usage: marshal undo <id>')); console.log('Undone.'); },
  done() { console.log(`Done: ${Life.safeText(Life.setItem(itemId(args[0] || die('Usage: marshal done <item number or id>')), 'done'))}`); },
  snooze() {
    if (!args[0] || !opt('--on')) die('Usage: marshal snooze <item number or id> --on 2026-12-20');
    const until = onDay();
    console.log(`Hidden until ${until}: ${Life.safeText(Life.snoozeItem(itemId(args[0]), until))}`);
  },

  async plan() {
    const day = zoneDay();
    if (flags.has('--now')) {
      console.log('The CEO is looking at every project (a minute or two)...');
      mergePlan(await runCeo({ life: await lifeContext() }));
    }
    showPlan(loadPlan(day));
  },

  approve() {
    const day = zoneDay();
    const plan = loadPlan(day) || die('No plan today.');
    const nums = taskNums();
    if (!selectProposed(plan, nums).length) die(`No task ${nums === 'all' ? '' : `${nums.join(', ')} `}is waiting for approval.`);
    const r = approveTasks(day, nums);
    if (r.approved.length) console.log(`Approved ${r.approved.join(', ')}.`);
    for (const x of r.failed) console.log(`Task ${x.n} stays unapproved: ${x.error}`);
    const started = startQueued(day, { dispatch, max: loadModels().maxParallelRuns || 4,
      weekRuns: weekRunCounts(readJson(p.runs, []), new Date()) });
    for (const x of started) console.log(`Started task ${x.n}: run ${x.run.id} (${x.run.status})`);
    const waitingRoom = loadPlan(day).tasks.filter((t) => t.status === 'queued').length;
    if (waitingRoom) console.log(`${waitingRoom} queued; they start as agents finish.`);
  },

  skip() {
    const day = zoneDay();
    if (!loadPlan(day)) die('No plan today.');
    const n = taskNums();
    const done = updatePlan(day, (plan) => skipTasks(plan, n));
    console.log(done.length ? `Skipped ${done.join(', ')}.` : 'Nothing to skip.');
  },

  open: () => spawnSync('open', [CONSOLE_URL]),
  serve: () => serve(),

  status() {
    const runs = readJson(p.runs, []);
    const state = readJson(p.state, {});
    console.log('Projects');
    for (const x of loadProjects()) {
      const busy = runs.filter((r) => r.project === x.id && r.status === 'running').length;
      console.log(`  ${x.name.padEnd(18)} ${x.active ? 'active' : 'parked'}${x.autopilot ? '  autopilot' : ''}${x.autoMerge ? '  auto-merge' : ''}${busy ? `  ${busy} running` : ''}`);
    }
    const waiting = state.waiting || [];
    if (state.updatedAt) console.log(`\nLast check: ${zoneTime(new Date(state.updatedAt))}`);
    const { now, merges, later } = needs();
    if (now.length) console.log('\nNeeds you');
    const num = numbered('needs', now.map((w) => w.key));
    now.forEach((w) => console.log(`  ${num[w.key]}. ${w.safe || w.text}${w.options ? ` [${w.options.map((o, k) => `${k + 1}) ${o}${k === w.recommend ? ' (pick)' : ''}`).join(' ')}]` : ''}${w.url ? `\n     ${w.url}` : ''}`));
    if (merges.length) console.log(`\nReviewed, ready to merge\n${merges.map((w) => `  - ${w.text}\n    ${w.url}`).join('\n')}`);
    if (later.length) console.log(flags.has('--all') ? `\nCan wait\n${later.map((w) => `  - ${w.safe || w.text}${w.url ? `\n    ${w.url}` : ''}`).join('\n')}` : `\n${later.length} more can wait (marshal status --all)`);
    const wk = weekRunCounts(runs, new Date());
    console.log(`\nMarshal runs, last 7 days: Fable ${wk.fable}, Opus ${wk.opus}, Haiku ${wk.haiku}`);
    if (state.errors?.length) console.log(`Problems on the last check: ${state.errors.join('; ')}`);
    return waiting;
  },

  send() {
    const [target, ...words] = args;
    const text = words.join(' ').trim();
    if (!target || !text) die('Usage: marshal send <project|all> "<what to do>" [--kind build|review|design|plan|ask]');
    const kind = opt('--kind') || 'build';
    const models = loadModels();
    pickModel(kind, { weekRuns: {}, config: models, localUp: false });
    const targets = target === 'all'
      ? loadProjects().filter((x) => x.active && x.kind === 'code' && x.id !== 'marshal')
      : [project(target)];
    const weekRuns = weekRunCounts(readJson(p.runs, []), new Date());
    for (const t of targets) {
      if (!t.active) die(`${t.name} is parked. Run: marshal activate ${t.id}`);
      const run = dispatch(t, kind, text, { dryRun: flags.has('--dry-run'), weekRuns });
      console.log(`${t.name}: ${run.status} · ${kind} on ${run.model}${run.bgId ? ` · run ${run.id} (claude attach ${run.bgId})` : ''}${run.error ? ` · ${run.error}` : ''}`);
    }
  },

  park: () => (setFlag(project(args[0]).id, 'active', false), console.log(`${project(args[0]).name} parked.`)),
  activate: () => (setFlag(project(args[0]).id, 'active', true), console.log(`${project(args[0]).name} active.`)),
  automerge() {
    const [name, onOff] = args;
    if (!['on', 'off'].includes(onOff)) die('Usage: marshal automerge <project> on|off');
    setFlag(project(name).id, 'autoMerge', onOff === 'on');
    console.log(`${project(name).name}: auto-merge ${onOff} (Marshal merges PRs that passed review and CI).`);
  },
  autopilot() {
    const [name, onOff] = args;
    if (!['on', 'off'].includes(onOff)) die('Usage: marshal autopilot <project> on|off');
    setFlag(project(name).id, 'autopilot', onOff === 'on');
    console.log(`${project(name).name}: autopilot ${onOff}.`);
  },

  runs() {
    const runs = readJson(p.runs, []).slice(flags.has('--all') ? 0 : -15);
    for (const r of runs)
      console.log(`${r.id}  ${r.project.padEnd(14)} ${r.kind.padEnd(7)} ${r.model.padEnd(6)} ${r.status.padEnd(8)} ${r.prUrl || ''}${r.summary ? `\n        ${r.summary}` : ''}`);
  },

  ack() {
    if (!readJson(p.runs, []).some((x) => x.id === args[0])) die(`No run ${args[0]}`);
    updateJson(p.runs, [], (runs) => runs.map((x) => (x.id === args[0] ? { ...x, acked: true, ackedAt: new Date().toISOString() } : x)));
    console.log(`Cleared run ${args[0]} from the waiting list.`);
  },

  auth() {
    const [tier, mode] = args;
    if (!['haiku', 'sonnet', 'opus', 'fable'].includes(tier) || !['subscription', 'api'].includes(mode))
      die('Usage: marshal auth haiku|sonnet|opus|fable subscription|api\nAPI key: security add-generic-password -s marshal-anthropic-api -a marshal -w');
    const cfg = readJson(p.config, {});
    cfg.auth = { ...(cfg.auth || {}), byTier: { ...(cfg.auth?.byTier || {}), [tier]: mode } };
    writeJson(p.config, cfg);
    console.log(`${tier} now signs in with ${mode === 'api' ? 'the API key in Keychain item marshal-anthropic-api' : 'your Claude subscription'}.`);
  },

  local() {
    const [onOff, model] = args;
    const cfg = readJson(p.config, {});
    if (onOff === 'on' && model) cfg.local = { ...(cfg.local || {}), enabled: true, model };
    else if (onOff === 'off') cfg.local = { ...(cfg.local || {}), enabled: false };
    else die('Usage: marshal local on <ollama model> | marshal local off');
    writeJson(p.config, cfg);
    console.log(onOff === 'on' ? `Sorting and status now use ${model} when Ollama answers.` : 'Local model off.');
  },

  async tick() {
    try {
      if (statSync(join(p.logs, 'tick.log')).size > 1_000_000) truncateSync(join(p.logs, 'tick.log'), 0);
    } catch { /* no log yet */ }
    // A Mac set up before the rename gets the marshal command next to the old one before the chief restarts with it.
    if (!flags.has('--dry-run')) try { const made = linkOldInstall(); if (made) console.log(`${new Date().toISOString()} linked ${made}`); } catch { /* next time */ }
    if (!flags.has('--dry-run') && readJson(p.config, {}).session !== false) {
      const did = keepChief();
      if (did !== 'running') console.log(`${new Date().toISOString()} chief ${did}`);
      deliver();
    }
    // Its own process: a slow mail or coach call never holds up the project check, or the other way round.
    if (!flags.has('--dry-run')) spawn(process.execPath, [join(repoRoot, 'bin', 'marshal.mjs'), 'life', 'pass'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }).unref();
    const quiet = flags.has('--quiet');
    const r = await tick({ dryRun: flags.has('--dry-run'), log: (m) => console.log(`${new Date().toISOString()} ${m}`) });
    if (r.skipped) return quiet || console.log(r.skipped);
    if (r.errors.length) console.log(`${new Date().toISOString()} problems: ${r.errors.join('; ')}`);
    if (!quiet) for (const w of r.waiting) console.log(`- ${w.safe || w.text}${w.url ? ` ${w.url}` : ''}`);
    // Once an hour, after the check has saved its state: take merged Marshal code live.
    const upd = join(p.home, 'update.json');
    if (!flags.has('--dry-run') && readJson(p.config, {}).selfUpdate !== false &&
      Date.now() - (readJson(upd, {}).at || 0) > 3_600_000) {
      writeJson(upd, { at: Date.now() });
      selfUpdate(repoRoot, { log: (m) => console.log(`${new Date().toISOString()} ${m}`) });
    }
  },

  // Claude Code calls this when the chief is about to ask him something (see lib/permit.mjs).
  async permit() {
    const out = await permit(readFileSync(0, 'utf8'));
    if (out) console.log(out);
  },
  // Not on the chief's free list: from his phone it shows him a question first.
  merge() {
    if (!args.length) {
      const ready = readyToMerge();
      return console.log(ready.length ? ready.map((w) => `${w.text}\n  ${w.url}`).join('\n') : 'Nothing is ready to merge.');
    }
    const r = mergeReviewed(args[0] === 'all' ? 'all' : args, { anyway: flags.has('--anyway') && args[0] !== 'all' });
    for (const m of r.merged) console.log(`Merged ${m.text}\n  ${m.url}`);
    for (const m of r.failed) console.log(`Not merged ${m.text}: ${m.error}\n  ${m.url}`);
    for (const m of r.left) console.log(`Left out ${m.text}: merge it on its own, with --anyway, only if he says so\n  ${m.url}`);
  },
  chief() {
    const s = chiefStatus();
    const what = { ready: 'ready', busy: 'working', draft: 'has an unsent message in its input', dialog: 'waits for your OK', unknown: 'on a screen Marshal does not know (see it with: tmux attach -t marshal)' };
    console.log(`Chief: ${s.up ? what[s.state] : 'not running (start it with: marshal up)'}`);
    if (s.queued) console.log(`${s.queued} console message(s) waiting to be delivered.`);
    for (const m of readThread({ limit: 6 }).messages) console.log(`- ${m.role}: ${m.text.split('\n')[0].slice(0, 120)}`);
  },
  // The first run on a new Mac: who you are, your time zone, your projects and your notes. Sign-ins stay yours.
  async setup() {
    const { createInterface } = await import('node:readline/promises');
    // Answers can be typed, or piped in one per line.
    const piped = process.stdin.isTTY ? null : readFileSync(0, 'utf8').split('\n');
    const rl = piped ? null : createInterface({ input: process.stdin, output: process.stdout });
    const ask = async (q, def = '') => {
      if (!piped) return (await rl.question(def ? `${q} [${def}]: ` : `${q}: `)).trim() || def;
      const a = (piped.shift() ?? '').trim() || def;
      console.log(`${q}: ${a}`);
      return a;
    };
    console.log('Setup. Press Enter to keep what is in brackets.\n');
    const cfg = readJson(p.config, {});
    const name = await ask('Your name', cfg.name || '');
    const timezone = await ask('Your time zone', cfg.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone);
    const folder = await ask('The folder with your code projects', '~/Projects');
    const found = existsSync(expandHome(folder)) ? scanProjects(folder) : [];
    console.log(found.length ? `Found ${found.length}: ${found.map((x) => x.name).join(', ')}.` : 'No git projects there.');
    const add = found.length > 0 && /^y/i.test(await ask('Add them? Agents work only in projects you turn on (y/n)', 'y'));
    const vault = await ask('Your notes folder, if you have one (an Obsidian vault works)', cfg.vault || '');
    rl?.close();
    const r = applySetup({ name, timezone, vault: vault || undefined, projects: add ? found : undefined });
    console.log(`\nSaved your settings${add ? ` and ${r.projects} project(s)` : ''} in ${p.home}.`);
    console.log('Next: marshal install (the background check and the console), then marshal doctor to see what is connected.');
  },
  // Everything Marshal talks to, checked without a model call, with the one step that fixes what is broken.
  // Finished worktrees (lib/cleanup.mjs): what is done and what stays, and with --yes, the finished ones to the Trash.
  cleanup() {
    const found = scanLeftovers({ projects: loadProjects(), runs: readJson(p.runs, []) });
    const done = found.filter((x) => x.verdict !== 'keep');
    const kept = found.filter((x) => x.verdict === 'keep');
    const total = (xs) => kbSize(xs.reduce((n, x) => n + (x.kb || 0), 0));
    if (done.length) console.log(`Finished (${done.length}, ${total(done)}):`);
    for (const x of done) console.log(`  ${x.project}: ${basename(x.path)}, ${kbSize(x.kb)} (${x.why})`);
    if (kept.length) console.log(`${done.length ? '\n' : ''}Kept (${kept.length}):`);
    for (const x of kept) console.log(`  ${x.project}: ${basename(x.path)} (${x.why})`);
    if (!done.length) return console.log(found.length ? '\nNothing finished to clean up.' : 'No worktrees.');
    if (!flags.has('--yes')) return console.log('\nmarshal cleanup --yes moves the finished ones to the Trash and deletes their branches.');
    const moved = done.filter((x) => removeWorktree(x));
    writeJson(p.leftovers, found.filter((x) => !moved.includes(x)));
    updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => !String(w.key).startsWith('tidy:')) }));
    console.log(`\nMoved ${moved.length} to the Trash, ${total(moved)}.${moved.length < done.length ? ` ${done.length - moved.length} changed since the check and stay.` : ''}`);
  },
  async doctor() {
    const list = await checkConnections();
    const mark = (c) => (c.ok === true ? '✓' : c.ok === false ? '✗' : '-');
    const groups = { core: 'Marshal', apple: 'Apple (Calendar, Reminders, Mail)', claude: "Claude's connectors", providers: "Other companies' models: API keys and sign-ins", optional: 'Optional' };
    for (const [g, title] of Object.entries(groups)) {
      const xs = list.filter((c) => c.group === g);
      if (!xs.length) continue;
      console.log(`\n${title}`);
      for (const c of xs) console.log(`  ${mark(c)} ${c.name}: ${c.detail}${c.ok === true ? '' : `. ${c.fix}`}`);
    }
    const bad = failing(list);
    console.log(bad.length ? `\n${bad.length} to fix.` : '\nEverything Marshal uses is connected.');
    if (bad.length) process.exitCode = 1;
  },
  // Money from Personal Finance (through the Claude app), or a file from Monarch, YNAB, Mint, Copilot or a bank.
  money() {
    const [sub, file] = args;
    if (sub === 'connect') {
      const link = join(homedir(), '.local', 'bin', 'marshal');
      const script = (() => { try { return lstatSync(link) && link; } catch { return join(repoRoot, 'bin', 'marshal.mjs'); } })();
      const r = connectClaudeApp({ script });
      console.log(r.changed ? `The Claude app now has the marshal connector (${r.backup ? `its settings were copied to ${r.backup}` : 'new settings file'}).` : 'The Claude app already has the marshal connector.');
      return console.log('Quit and reopen the Claude app. Then, in a chat with Personal Finance on, say "Sync my money to Marshal" (marshal money prompt prints the whole request).');
    }
    if (sub === 'prompt') return console.log(moneyPrompt());
    if (sub === 'import') {
      if (!file || !existsSync(file)) die('Usage: marshal money import <file> (CSV or OFX/QFX)');
      const r = importFile(readFileSync(file, 'utf8'), basename(file));
      return console.log(`${r.format}: ${r.added} new, ${r.updated} updated, ${r.merged} already there from another source, ${r.skipped} skipped, ${r.accounts} account(s).`);
    }
    die('Usage: marshal money connect | marshal money prompt | marshal money import <file>');
  },
  // The local connector the Claude app starts, for the Marshal Money page: it can only save a money snapshot.
  mcp: () => serveMcp(),
  up: () => console.log(`Marshal session: ${sessionUp()}. Attach with: tmux attach -t marshal (leave with Ctrl-b d)`),
  install: () => console.log(install()),
  uninstall: () => (uninstall(), console.log('Removed the launchd job, the marshal link and the tmux session.')),
  version: () => console.log(JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version),
  help: () => console.log(readFileSync(join(repoRoot, 'README.md'), 'utf8').split('## Commands')[1]?.split('\n## ')[0] || ''),
};

Promise.resolve().then(() => (commands[cmd] || (() => die(`Unknown command ${cmd}. Try: marshal help`)))())
  .catch((e) => die(e.message || String(e)));
