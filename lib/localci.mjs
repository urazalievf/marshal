// Runs a project's CI on this Mac instead of on GitHub: the steps of its push and pull request workflows, or the project's
// own "check" command (projects.json), in a worktree of its own at one commit, which is removed afterwards.
//
// It runs only what tests the code. Anything that deploys, publishes, pushes, installs on this Mac or needs a secret is
// skipped and named, and so are GitHub actions (checkout, setup-node...: this Mac's own tools are used). Tokens in the
// environment are not passed on. A commit runs here only when it is on one of the project's own branches on GitHub, so
// code from someone else's fork never runs on this Mac.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { paths, repoRoot, expandHome } from './paths.mjs';
import { readJson, updateJson } from './store.mjs';

const MIN = 60_000;
export const STEP_MS = 30 * MIN;
export const TOTAL_MS = 60 * MIN;

// YAML through the Ruby every Mac has: no package to install. Ruby reads "on:" as true, as YAML 1.1 says.
export function parseWorkflow(file, { run = spawnSync } = {}) {
  const r = run('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.safe_load(File.read(ARGV[0]), aliases: true))', file],
    { encoding: 'utf8', timeout: 20_000 });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

export function triggers(wf) {
  const on = wf?.on ?? wf?.true;
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on;
  return on && typeof on === 'object' ? Object.keys(on) : [];
}

// The rows of a job's matrix: every combination of its lists, with include added or merged in and exclude taken out.
export function expandMatrix(matrix) {
  if (!matrix) return [{}];
  if (typeof matrix !== 'object') return null;
  const { include = [], exclude = [], ...lists } = matrix;
  if (Object.values(lists).some((v) => !Array.isArray(v)) || !Array.isArray(include) || !Array.isArray(exclude)) return null;
  const keys = Object.keys(lists);
  let rows = keys.length ? keys.reduce((acc, k) => acc.flatMap((row) => lists[k].map((v) => ({ ...row, [k]: v }))), [{}]) : [];
  const same = (row, part) => Object.entries(part).every(([k, v]) => JSON.stringify(row[k]) === JSON.stringify(v));
  rows = rows.filter((row) => !exclude.some((x) => same(row, x)));
  for (const inc of include) {
    const base = Object.fromEntries(Object.entries(inc).filter(([k]) => keys.includes(k)));
    const hits = keys.length ? rows.filter((row) => same(row, base)) : [];
    if (hits.length && Object.keys(base).length) hits.forEach((row) => Object.assign(row, inc));
    else rows.push({ ...inc });
  }
  return rows.length ? rows : [{}];
}

// ${{ ... }} filled in where this Mac knows the answer; anything else is left for the step to be skipped.
const KNOWN = { 'runner.os': 'macOS', 'runner.environment': 'self-hosted', 'github.event_name': 'push' };
const lookup = (expr, ctx) => {
  const m = /^(matrix|env)\.([\w-]+)$/.exec(expr);
  if (m) return ctx[m[1]]?.[m[2]];
  return KNOWN[expr];
};
export const fill = (text, ctx) => String(text ?? '').replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (all, expr) => {
  const v = lookup(expr, ctx);
  return v === undefined || v === null ? all : String(v);
});

// An if: this Mac can answer. true and false, or null when only GitHub knows.
export function condition(expr, ctx) {
  if (expr === undefined || expr === null || expr === true) return true;
  if (expr === false) return false;
  let s = String(expr).trim().replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
  if (/^(always|success)\(\)$|^!cancelled\(\)$|^true$/.test(s)) return true;
  if (/^(failure|cancelled)\(\)$|^false$/.test(s)) return false;
  s = s.replace(/\b(?:matrix|env)\.[\w-]+|\b(?:runner\.os|runner\.environment|github\.event_name)\b/g, (e) => {
    const v = lookup(e, ctx);
    return v === undefined || v === null ? e : `'${String(v).replace(/'/g, '')}'`;
  });
  const m = /^'([^']*)'\s*(==|!=)\s*'([^']*)'$/.exec(s);
  if (!m) return null;
  return m[2] === '==' ? m[1].toLowerCase() === m[3].toLowerCase() : m[1].toLowerCase() !== m[3].toLowerCase();
}

const SECRET = /\$\{\{[^}]*\b(?:secrets\.|github\.token)/;
const DEPLOY = /\b(?:deploy\w*|publish\w*|wrangler|firebase(?:-tools)?|vercel|netlify|fastlane|notarytool|altool|twine|heroku|flyctl|terraform\s+apply|kubectl|docker\s+push|clasp\s+push|semantic-release|upload)\b/i;
const PUSHES = /\bgit\s+push\b|\bgh\s+(?:release|pr\s+(?:create|merge)|workflow\s+run)\b/i;
const INSTALLS = /\bsudo\b|\bapt(?:-get)?\s|\bbrew\s+(?:install|upgrade|tap|link)\b|\bnpm\s+(?:i|install)\s+(?:-g|--global)\b|\bdefaults\s+write\b|\bxcode-select\s+-s\b|\bsecurity\s+(?:import|create-keychain|unlock-keychain|delete-keychain|set-key-partition-list)\b|\bsoftwareupdate\b/i;
// Skipped for these, a passing run still tested everything a commit could break here.
const HARMLESS = new Set(['a GitHub action', 'deploys or publishes', 'pushes', 'installs on this Mac', 'a deployment']);

function stepPlan(step, ctx, jobEnv) {
  const name = fill(step.name, ctx) || (step.run ? String(step.run).split('\n')[0].slice(0, 80) : step.uses) || 'step';
  const env = { ...jobEnv };
  for (const [k, v] of Object.entries(step.env || {})) env[k] = fill(v, ctx);
  const local = { ...ctx, env: { ...ctx.env, ...env } };
  const run = step.run === undefined ? null : fill(step.run, local);
  const out = { name, run, cwd: fill(step['working-directory'] ?? ctx.cwd ?? '', local), env, shell: step.shell || null, skip: null };
  const shell = step.shell ? String(step.shell).split(/\s/)[0] : 'bash';
  const ok = condition(step.if, local);
  out.skip = step.uses ? 'a GitHub action'
    : SECRET.test(JSON.stringify(step)) ? 'needs a secret'
    : ok === null ? 'only runs on GitHub'
    : ok === false ? 'not on this Mac'
    : !['bash', 'sh'].includes(shell) ? `runs in ${shell}`
    : run === null ? 'nothing to run'
    : /\$\{\{/.test(run) || Object.values(env).some((v) => /\$\{\{/.test(String(v))) ? 'needs GitHub\'s context'
    : PUSHES.test(run) ? 'pushes'
    : DEPLOY.test(`${run}\n${name}`) ? 'deploys or publishes'
    : INSTALLS.test(run) ? 'installs on this Mac'
    : null;
  return out;
}

// Every job of the workflows that run on a push or a pull request, one per matrix row, with what would be skipped and why.
export function planWorkflows(workflows) {
  const jobs = [];
  for (const wf of workflows) {
    if (!wf || !triggers(wf).some((t) => t === 'push' || t === 'pull_request')) continue;
    const wfEnv = Object.fromEntries(Object.entries(wf.env || {}).filter(([, v]) => !SECRET.test(`${v}`)).map(([k, v]) => [k, String(v)]));
    for (const [id, job] of Object.entries(wf.jobs || {})) {
      const rows = expandMatrix(job.strategy?.matrix);
      for (const matrix of rows || [{}]) {
        const ctx = { matrix, env: wfEnv, cwd: job.defaults?.run?.['working-directory'] ?? wf.defaults?.run?.['working-directory'] };
        const jobEnv = Object.fromEntries(Object.entries(job.env || {}).filter(([, v]) => !SECRET.test(`${v}`)).map(([k, v]) => [k, fill(v, ctx)]));
        ctx.env = { ...wfEnv, ...jobEnv };
        const vals = Object.values(matrix).filter((v) => typeof v !== 'object');
        const name = job.name ? fill(job.name, ctx) : `${id}${vals.length ? ` (${vals.join(', ')})` : ''}`;
        const ok = condition(job.if, ctx);
        const skip = job.uses ? 'a reusable workflow'
          : !rows ? 'needs GitHub\'s context'
          : job.environment ? 'a deployment'
          : /deploy|publish|release/i.test(`${id} ${job.name || ''}`) ? 'deploys or publishes'
          : job.container || job.services ? 'needs a container'
          : ok === null ? 'only runs on GitHub'
          : ok === false ? 'not on this Mac'
          : null;
        jobs.push({ workflow: wf.name || wf.file || '', id, name, skip, steps: skip ? [] : (job.steps || []).map((s) => stepPlan(s, ctx, jobEnv)) });
      }
    }
  }
  return jobs;
}

export function planFor(dir, { check = null, run = spawnSync } = {}) {
  if (check) return [{ workflow: 'check', id: 'check', name: 'Check', skip: null, steps: [{ name: check, run: check, cwd: '', env: {}, shell: null, skip: null }] }];
  const wfDir = join(dir, '.github', 'workflows');
  if (!existsSync(wfDir)) return [];
  const files = readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f)).sort();
  return planWorkflows(files.map((f) => {
    const wf = parseWorkflow(join(wfDir, f), { run });
    return wf ? { file: f, ...wf } : null;
  }));
}

// Names that hold tokens, keys and passwords stay out of what the steps see.
const PRIVATE_ENV = /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|_KEY$|^KEY$|API_KEY|AUTH/i;
const tailOf = (file, lines = 40) => {
  try { return readFileSync(file, 'utf8').split('\n').slice(-lines - 1).join('\n').slice(-3000).trim(); } catch { return ''; }
};

function runStep(script, { cwd, env, ms, log, shell }) {
  return new Promise((resolve) => {
    const fd = openSync(log, 'a');
    const args = shell === 'sh' ? ['-e', '-c', script] : ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script];
    let timedOut = false;
    let p;
    const end = (code) => {
      if (timedOut) writeSync(fd, `\n[stopped after ${Math.round(ms / 1000)} seconds]\n`);
      closeSync(fd);
      resolve({ ok: code === 0 && !timedOut, timedOut });
    };
    try {
      p = spawn(shell === 'sh' ? 'sh' : 'bash', args, { cwd, env, stdio: ['ignore', fd, fd], detached: true });
    } catch (e) {
      writeSync(fd, `${e.message}\n`);
      return end(127);
    }
    const t = setTimeout(() => { timedOut = true; try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } }, ms);
    p.on('error', (e) => { clearTimeout(t); writeSync(fd, `${e.message}\n`); end(127); });
    p.on('close', (code) => { clearTimeout(t); end(code); });
  });
}

// Runs the planned jobs one after another; a job stops at its first failing step. passed: at least one step ran and none
// failed. complete: nothing was skipped that only GitHub could have run (a gated step, a secret, a container).
export async function runPlan(jobs, { cwd, logDir, env = process.env, stepMs = STEP_MS, totalMs = TOTAL_MS } = {}) {
  mkdirSync(logDir, { recursive: true });
  const base = Object.fromEntries(Object.entries(env).filter(([k]) => !PRIVATE_ENV.test(k)));
  base.CI = 'true';
  const start = Date.now();
  let ran = 0;
  let skipped = 0;
  let complete = true;
  const out = [];
  for (const [j, job] of jobs.entries()) {
    const r = { name: job.name, status: job.skip ? 'skipped' : 'passed', skip: job.skip || null, failed: null, tail: '', steps: [] };
    if (job.skip && !HARMLESS.has(job.skip)) complete = false;
    if (job.skip) skipped += 1;
    let broke = false;
    for (const [i, step] of (job.skip ? [] : job.steps).entries()) {
      if (step.skip) {
        skipped += 1;
        if (!HARMLESS.has(step.skip)) complete = false;
        r.steps.push({ name: step.name, status: 'skipped', skip: step.skip });
        continue;
      }
      const left = totalMs - (Date.now() - start);
      if (broke || left <= 0) {
        r.steps.push({ name: step.name, status: 'not run', skip: broke ? null : 'out of time' });
        if (!broke) { r.status = 'failed'; r.failed ||= `${step.name} (out of time)`; }
        continue;
      }
      const log = join(logDir, `${j + 1}-${i + 1}.log`);
      const t0 = Date.now();
      const res = await runStep(step.run, { cwd: join(cwd, step.cwd || ''), env: { ...base, ...step.env }, ms: Math.min(stepMs, left), log, shell: step.shell });
      ran += 1;
      r.steps.push({ name: step.name, status: res.ok ? 'passed' : 'failed', ms: Date.now() - t0, log });
      if (!res.ok) {
        broke = true;
        r.status = 'failed';
        r.failed = step.name;
        r.tail = tailOf(log);
      }
    }
    if (!job.skip && !r.steps.some((s) => s.status === 'passed' || s.status === 'failed')) r.status = r.status === 'failed' ? 'failed' : 'skipped';
    out.push(r);
  }
  const failed = out.some((r) => r.status === 'failed');
  return { status: failed ? 'failed' : ran ? 'passed' : 'nothing', complete, ran, skipped, jobs: out };
}

const git = (cwd, args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 120_000 });

// xcodebuild keeps a build folder per checkout in DerivedData; the ones for a run's worktree go when the worktree goes.
export function dropDerivedData(wt, home = homedir()) {
  const dd = join(home, 'Library', 'Developer', 'Xcode', 'DerivedData');
  const gone = [];
  let names = [];
  try { names = readdirSync(dd); } catch { return gone; }
  for (const name of names) {
    let ws = '';
    try { ws = /<key>WorkspacePath<\/key>\s*<string>([^<]*)<\/string>/.exec(readFileSync(join(dd, name, 'info.plist'), 'utf8'))?.[1] || ''; } catch { continue; }
    if (ws === wt || ws.startsWith(`${wt}/`)) {
      rmSync(join(dd, name), { recursive: true, force: true });
      gone.push(name);
    }
  }
  return gone;
}

// One commit of a project, run here. The worktree is the run's own scratch copy and is removed whatever happens.
export async function runLocal({ project, sha, id = randomBytes(5).toString('hex'), env, stepMs, totalMs }) {
  const repo = expandHome(project.path || '');
  const base = { id, project: project.id, sha, startedAt: new Date().toISOString() };
  const stop = (note) => ({ ...base, status: 'error', note, jobs: [], endedAt: new Date().toISOString() });
  if (!repo || !existsSync(join(repo, '.git'))) return stop('There is no checkout of this project on this Mac');
  git(repo, ['fetch', '-q', 'origin']);
  const full = git(repo, ['rev-parse', '--verify', '-q', `${sha}^{commit}`]).stdout.trim();
  if (!full) return stop('That commit is not in this checkout');
  if (!git(repo, ['branch', '-r', '--contains', full]).stdout.trim()) return stop('That commit is on none of the project\'s own branches, so it does not run here');
  const wt = join(repo, '.claude', 'worktrees', `ci-${id}`);
  mkdirSync(join(repo, '.claude', 'worktrees'), { recursive: true });
  const add = git(repo, ['worktree', 'add', '-q', '--detach', wt, full]);
  if (add.status !== 0) return stop(`Could not check it out: ${(add.stderr || '').trim().slice(0, 200)}`);
  try {
    const jobs = planFor(wt, { check: project.check || null });
    const r = await runPlan(jobs, { cwd: wt, logDir: join(paths().home, 'ci', id), env, stepMs, totalMs });
    return { ...base, sha: full, ...r, endedAt: new Date().toISOString() };
  } finally {
    git(repo, ['worktree', 'remove', '--force', wt]);
    if (existsSync(wt)) rmSync(wt, { recursive: true, force: true });
    git(repo, ['worktree', 'prune']);
    dropDerivedData(wt);
  }
}

// The list of local runs (localci.json): asked for by the tick, the pipeline or him, run one at a time by `marshal ci run`.
const file = () => join(paths().home, 'localci.json');
const KEEP = 50;
const RECENT_MS = 6 * 3_600_000;
export const localRuns = () => readJson(file(), []);
export const localFor = (project, sha) => localRuns().filter((x) => x.project === project && x.sha === sha).at(-1) || null;
export const localById = (id) => localRuns().find((x) => x.id === id) || null;

// The same commit is asked for once: a run that is waiting, going, or finished in the last six hours is the answer.
export function requestLocal({ project, repo, sha, for: why }, now = new Date()) {
  let out;
  updateJson(file(), [], (list) => {
    const same = list.filter((x) => x.project === project && x.sha === sha).at(-1);
    const fresh = same && (['queued', 'running'].includes(same.status) || (same.endedAt && now - new Date(same.endedAt) < RECENT_MS && same.status !== 'error'));
    if (fresh) {
      out = { ...same, for: [...new Set([...(same.for || []), why].filter(Boolean))] };
      return list.map((x) => (x.id === same.id ? out : x));
    }
    out = { id: randomBytes(5).toString('hex'), project, repo, sha, for: why ? [why] : [], status: 'queued', requestedAt: now.toISOString() };
    return [...list, out].slice(-KEEP);
  });
  return out;
}

export function finishLocal(id, result) {
  const keep = { status: result.status, note: result.note || null, complete: result.complete ?? null, ran: result.ran ?? 0, skipped: result.skipped ?? 0,
    sha: result.sha, endedAt: result.endedAt || new Date().toISOString(),
    jobs: (result.jobs || []).map((j) => ({ name: j.name, status: j.status, skip: j.skip || null, failed: j.failed || null, tail: j.tail || '',
      steps: (j.steps || []).map((s) => ({ name: s.name, status: s.status, skip: s.skip || null, ms: s.ms })) })) };
  updateJson(file(), [], (list) => list.map((x) => (x.id === id ? { ...x, ...keep, sha: x.sha } : x)));
}

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Starts the oldest waiting run when none is going. A run whose process is gone is marked as stopped.
export function startNext({ spawn: start = spawn, now = new Date(), alive = pidAlive } = {}) {
  let next = null;
  updateJson(file(), [], (list) => {
    const out = list.map((x) => (x.status === 'running' && !alive(x.pid) ? { ...x, status: 'error', note: 'It stopped before it finished', endedAt: now.toISOString() } : x));
    if (out.some((x) => x.status === 'running')) return out;
    next = out.find((x) => x.status === 'queued') || null;
    if (!next) return out;
    const p = start(process.execPath, [join(repoRoot, 'bin', 'marshal.mjs'), 'ci', 'run', next.id], { detached: true, stdio: 'ignore' });
    p.unref?.();
    return out.map((x) => (x.id === next.id ? { ...x, status: 'running', pid: p.pid, startedAt: now.toISOString() } : x));
  });
  if (next) pruneLogs(now);
  return next?.id || null;
}

// Step logs are kept a week.
function pruneLogs(now) {
  const dir = join(paths().home, 'ci');
  try {
    for (const d of readdirSync(dir)) {
      if (now - statSync(join(dir, d)).mtimeMs > 7 * 86_400_000) rmSync(join(dir, d), { recursive: true, force: true });
    }
  } catch { /* none yet */ }
}

// One line for him: what ran, what failed, what could not run here.
export function localLine(r) {
  if (!r) return '';
  if (r.status === 'queued') return 'waiting to run on this Mac';
  if (r.status === 'running') return 'running on this Mac now';
  if (r.status === 'error') return `could not run on this Mac: ${r.note || 'unknown error'}`;
  if (r.status === 'nothing') return 'nothing in its workflows can run on this Mac';
  const bad = (r.jobs || []).find((j) => j.status === 'failed');
  if (bad) return `failed on this Mac: ${bad.name}, ${bad.failed}`;
  return `passed on this Mac (${r.ran} step${r.ran === 1 ? '' : 's'} ran${r.skipped ? `, ${r.skipped} skipped` : ''}${r.complete ? '' : ', some only GitHub can run'})`;
}
