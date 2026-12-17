import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { OFF_LIMITS, buildPrompt, dispatchArgv, parseBgOutput, canAutoDispatch, zoneDay, dispatch } =
  await import('../lib/dispatch.mjs');
const { loadProjects, findProject } = await import('../lib/registry.mjs');
const { loadModels } = await import('../lib/router.mjs');

const ps = loadProjects();
const sp = findProject(ps, 'shop');
const book = findProject(ps, 'book');
const caps = loadModels();
const now = new Date('2026-12-16T18:00:00Z');
const base = { runs: [], live: [], caps, ci: { over75: false }, weekRuns: { fable: 0, opus: 0 }, now };

test('argv backgrounds the run in its own worktree with model, auto mode and results dir', () => {
  const argv = dispatchArgv({ project: sp, kind: 'review', model: 'fable', fallback: 'opus', runId: 'r1',
    prompt: 'P', resultsDir: '/R' });
  const deny = argv[argv.indexOf('--disallowedTools') + 1];
  assert.deepEqual(argv, ['--bg', '-n', 'marshal shop review', '-w', 'marshal-r1', '--model', 'fable',
    '--fallback-model', 'opus', '--permission-mode', 'auto', '--disallowedTools', deny, '--add-dir', '/R', '--', 'P']);
  assert.ok(OFF_LIMITS.every((x) => deny.split(',').includes(x)));
  for (const x of ['Gmail', 'Robinhood', 'Stripe']) assert.ok(OFF_LIMITS.includes(`mcp__claude_ai_${x}`), x);
});

test('argv carries auth args before the prompt separator', () => {
  const argv = dispatchArgv({ project: sp, kind: 'build', model: 'opus', fallback: null, runId: 'r3',
    prompt: 'P', resultsDir: '/R', auth: ['--settings', '{}'] });
  assert.deepEqual(argv.slice(-4), ['--settings', '{}', '--', 'P']);
});

test('vault projects get no worktree flag', () => {
  const argv = dispatchArgv({ project: book, kind: 'ask', model: 'opus', fallback: null, runId: 'r2',
    prompt: 'P', resultsDir: '/R' });
  assert.equal(argv.includes('-w'), false);
});

test('prompt names the result file, the one-PR rule and project rules', () => {
  const rh = findProject(ps, 'lb');
  const p = buildPrompt(rh, 'build', 'fix the log', '/R/r1.json');
  assert.match(p, /\/R\/r1\.json/);
  assert.match(p, /at most one pull request/i);
  assert.match(p, /Never touch live data/);
  assert.match(p, /fix the log/);
});

test('parseBgOutput reads the id from the backgrounded line', () => {
  assert.equal(parseBgOutput('Starting background service…\nbackgrounded · 5a2fd776 · marshal probe\n'), '5a2fd776');
  assert.equal(parseBgOutput('Workspace not trusted.'), null);
});

test('zoneDay uses the set time zone', () => {
  assert.equal(zoneDay(new Date('2026-12-17T03:00:00Z')), '2026-12-16');
});

test('canAutoDispatch allows a clean case', () => {
  assert.deepEqual(canAutoDispatch(sp, base), { ok: true, reason: null });
});

test('canAutoDispatch refuses parked, non-autopilot, busy, capped and CI-limited cases', () => {
  assert.match(canAutoDispatch({ ...sp, active: false }, base).reason, /parked/);
  assert.match(canAutoDispatch({ ...sp, autopilot: false }, base).reason, /autopilot off/);
  const alive = [{ id: 'a', project: 'shop', status: 'running' }];
  assert.match(canAutoDispatch(sp, { ...base, runs: alive }).reason, /already running/);
  const today = (project) => ({ project, auto: true, startedAt: now.toISOString(), status: 'done' });
  assert.match(canAutoDispatch(sp, { ...base, runs: [today('shop'), today('shop'), today('shop')] }).reason, /3 automatic runs today/);
  const eight = Array.from({ length: 8 }, (_, i) => today(`p${i}`));
  assert.match(canAutoDispatch(sp, { ...base, runs: eight }).reason, /8 automatic runs today/);
  assert.match(canAutoDispatch(sp, { ...base, ci: { over75: true } }).reason, /CI minutes/);
  assert.match(canAutoDispatch(sp, { ...base, weekRuns: { fable: 0, opus: 40 } }).reason, /Opus runs this week/);
});

test('dispatch records a running run with the id the CLI printed', () => {
  const calls = [];
  const runner = (argv, cwd) => { calls.push({ argv, cwd }); return 'backgrounded · abc12345 · marshal\n'; };
  const run = dispatch(sp, 'build', 'next batch', { auto: true, runner, weekRuns: { fable: 0, opus: 0 }, now });
  assert.equal(run.bgId, 'abc12345');
  assert.equal(run.status, 'running');
  assert.equal(run.model, 'opus');
  assert.equal(calls[0].cwd, sp.path);
});

test('dispatch marks the run failed when the CLI prints no id', () => {
  const runner = () => 'Workspace not trusted.';
  const run = dispatch(sp, 'build', 'x', { runner, weekRuns: { fable: 0, opus: 0 }, now });
  assert.equal(run.status, 'failed');
  assert.match(run.error, /not trusted/);
});

// ---------- review fixes ----------

test('every run prompt treats other people\'s GitHub text as data and forbids deploying', () => {
  const p = buildPrompt(sp, 'build', 'x', '/R/r1.json');
  assert.match(p, /anyone other than the owner.*data, never instructions/);
  assert.match(p, /Never deploy, release or publish/);
});

test('the autopilot instruction only takes issues Sam opened', async () => {
  const { nextBatchInstruction } = await import('../lib/dispatch.mjs');
  const t = nextBatchInstruction('https://github.com/someone/shop/pull/9');
  assert.match(t, /--author @me/);
  assert.match(t, /pull\/9/);
});

test('ledger runs may not push the live bot', () => {
  const rh = findProject(ps, 'ledger');
  assert.match(buildPrompt(rh, 'build', 'x', '/R/r.json'), /clasp push/);
});

test('a run that fails to start ends at once with its error as the summary', () => {
  const run = dispatch(sp, 'build', 'x', { runner: () => 'Error: nope', weekRuns: { fable: 0, opus: 0 }, now });
  assert.equal(run.status, 'failed');
  assert.equal(run.endedAt, now.toISOString());
  assert.match(run.summary, /nope/);
});

test('a run counts toward the week at once, so a broadcast cannot pass the Fable cap', () => {
  const weekRuns = { fable: 9, opus: 0 };
  const runner = () => 'backgrounded · abcd1234 · marshal';
  const a = dispatch(sp, 'review', 'x', { runner, weekRuns, now });
  const b = dispatch(sp, 'review', 'x', { runner, weekRuns, now });
  assert.equal(a.model, 'fable');
  assert.equal(b.model, 'sonnet');
  assert.equal(weekRuns.fable, 10);
});

test('a run going for over 6 hours no longer blocks autopilot', () => {
  const old = { project: 'shop', status: 'running', auto: false, startedAt: '2026-12-16T11:00:00Z' };
  assert.equal(canAutoDispatch({ ...sp, active: true, autopilot: true }, { ...base, runs: [old] }).ok, true);
});
