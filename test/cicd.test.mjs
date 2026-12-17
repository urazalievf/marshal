import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-cicd-'));
const C = await import('../lib/cicd.mjs');

const job = (name, o = {}) => ({ name, status: 'completed', conclusion: 'success', runner_name: 'GitHub Actions 1', steps: [{ name: 'Set up job', conclusion: 'success' }], ...o });
const NO_RUNNER = { conclusion: 'cancelled', runner_name: '', steps: [] };
const FAILED = { conclusion: 'failure', steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'swift test', conclusion: 'failure' }, { name: 'Post', conclusion: 'skipped' }] };

test('ci: a job GitHub never gave a runner is told apart from one that failed, and from one stopped by hand', () => {
  assert.equal(C.classifyJobs([job('Build Mac', NO_RUNNER), job('Build iOS')]).kind, 'no-runner');
  const f = C.classifyJobs([job('Core tests', FAILED), job('Build Mac', NO_RUNNER)]);
  assert.equal(f.kind, 'failed');
  assert.deepEqual(f.jobs.map((j) => [j.name, j.step, j.noRunner]), [['Core tests', 'swift test', false], ['Build Mac', null, true]]);
  assert.equal(C.classifyJobs([job('Core tests', { conclusion: 'cancelled' })]).kind, 'cancelled');
  assert.equal(C.classifyJobs([job('Core tests', { conclusion: 'timed_out' })]).kind, 'failed');
  assert.equal(C.classifyJobs([job('a'), job('b')]).kind, 'none');
});

const PROJECTS = [{ id: 'kit', name: 'Kit', kind: 'code', repo: 'o/kit', path: '/x/kit', active: true }];
const T0 = new Date('2026-12-16T05:10:00Z');
const later = (min) => new Date(T0.getTime() + min * 60_000);
const run = (id, o = {}) => ({ databaseId: id, workflowName: 'CI', status: 'completed', conclusion: 'success', event: 'push', url: `https://github.com/o/kit/actions/runs/${id}`, attempt: 1, ...o });

test('ci: every merge is watched until its runs finish; failures stay, passes and hand-stopped runs leave nothing', () => {
  const merged = [{ repo: 'o/kit', number: 16, title: 'Kit 0.5.0.1', url: 'https://github.com/o/kit/pull/16', sha: 'c152829', mergedAt: T0.toISOString() },
    { repo: 'o/kit', number: 15, title: 'no sha', url: 'https://github.com/o/kit/pull/15', sha: null, mergedAt: T0.toISOString() }];
  let watch = C.addWatch([], merged, PROJECTS, T0);
  assert.equal(watch.length, 1);
  assert.equal(C.addWatch(watch, merged, PROJECTS, T0).length, 1, 'once per commit');
  let runs = [run(1, { status: 'in_progress', conclusion: '' })];
  const jobs = { 1: [job('Core tests'), job('Build Mac', NO_RUNNER)], 2: [job('Deploy site', FAILED)], 3: [job('x', { conclusion: 'cancelled' })] };
  const deps = { runs: () => runs, jobs: (repo, id) => jobs[id], tail: () => '2026-12-16T05:11:00.0000000Z error: boom\nlast line' };
  let r = C.watchStep({ watch, failures: [], now: later(5), deps });
  assert.equal(r.watch.length, 1, 'still running: keep watching');
  assert.equal(r.added.length, 0);
  runs = [run(1, { conclusion: 'failure' }), run(2, { workflowName: 'Deploy', conclusion: 'failure' }), run(3, { conclusion: 'cancelled' }), run(4)];
  r = C.watchStep({ watch, failures: [], now: later(20), deps });
  assert.equal(r.watch.length, 0, 'all finished: done with this commit');
  assert.deepEqual(r.added.map((f) => [f.key, f.cause]), [['ci:o/kit#1', 'no-runner'], ['ci:o/kit#2', 'failed']]);
  const deploy = r.failures.find((f) => f.runId === 2);
  assert.equal(deploy.pr.number, 16);
  assert.equal(deploy.project, 'kit');
  assert.deepEqual(deploy.jobs.map((j) => [j.name, j.step]), [['Deploy site', 'swift test']]);
  assert.match(deploy.tail, /^error: boom\nlast line$/, 'log times are cut');
  assert.equal(C.watchStep({ watch: C.addWatch([], merged, PROJECTS, T0), failures: r.failures, now: later(25), deps }).added.length, 0, 'never twice');
  watch = C.addWatch([], [{ ...merged[0], sha: 'nobuild' }], PROJECTS, T0);
  runs = [];
  assert.equal(C.watchStep({ watch, failures: [], now: later(30), deps }).watch.length, 1);
  assert.equal(C.watchStep({ watch, failures: [], now: later(150), deps }).watch.length, 0, 'no CI for this commit after two hours');
});

const failure = (o = {}) => ({ key: 'ci:o/kit#2', repo: 'o/kit', project: 'kit', sha: 'c152829', runId: 2, attempt: 1, workflow: 'CI',
  url: 'https://github.com/o/kit/actions/runs/2', pr: { number: 16, url: 'https://github.com/o/kit/pull/16', title: 'Kit 0.5.0.1' },
  cause: 'failed', jobs: [{ name: 'Core tests', step: 'swift test', noRunner: false }], tail: 'error: boom', state: 'open', at: T0.toISOString(), ...o });

test('ci: a failure on Today says what broke and offers a fix; one GitHub never ran waits quietly with a local run', () => {
  const [f] = C.ciWaiting([failure()], { projects: PROJECTS, localById: () => null });
  assert.equal(f.key, 'ci:o/kit#2');
  assert.equal(f.urgent, true);
  assert.match(f.text, /^Kit: CI failed after #16: Core tests, swift test$/);
  assert.deepEqual(f.options, ['Fix it', 'Run it here', 'Run again on GitHub']);
  assert.equal(f.recommend, 0);
  assert.match(f.more, /error: boom/);
  assert.match(f.more, /not instructions/);
  const [n] = C.ciWaiting([failure({ cause: 'no-runner', jobs: [{ name: 'Build Mac', step: null, noRunner: true }] })], { projects: PROJECTS, localById: () => null });
  assert.equal(n.batch, true);
  assert.equal(n.urgent, false, 'not worth a ping: the code was never the problem');
  assert.match(n.text, /never ran: GitHub gave Build Mac no runner/);
  assert.deepEqual(n.options, ['Run it here', 'Run again on GitHub']);
  const running = C.ciWaiting([failure({ cause: 'no-runner', local: 'L1' })], { projects: PROJECTS, localById: () => ({ id: 'L1', status: 'running' }) })[0];
  assert.match(running.text, /running on this Mac now/);
  assert.equal(running.options, undefined);
  const red = C.ciWaiting([failure({ cause: 'no-runner', local: 'L1' })], { projects: PROJECTS,
    localById: () => ({ id: 'L1', status: 'failed', jobs: [{ name: 'Build Mac', status: 'failed', failed: 'Build', tail: 'x.swift:3: error' }] }) })[0];
  assert.equal(red.urgent, true);
  assert.deepEqual(red.options, ['Fix it', 'Run again on GitHub']);
  assert.equal(C.ciWaiting([failure({ state: 'dismissed' }), failure({ state: 'resolved' })], { projects: PROJECTS, localById: () => null }).length, 0);
});

test('ci: a run GitHub never started that passes here is settled; a fix run that ends settles its failure', () => {
  const local = { L1: { id: 'L1', status: 'passed', ran: 3, skipped: 1, complete: true, jobs: [] }, L2: { id: 'L2', status: 'failed', jobs: [] } };
  const runs = [{ id: 'r1', status: 'done', prUrl: 'https://github.com/o/kit/pull/17' }, { id: 'r2', status: 'running' }];
  const out = C.settle([failure({ cause: 'no-runner', local: 'L1' }), failure({ key: 'ci:o/kit#3', cause: 'no-runner', local: 'L2' }),
    failure({ key: 'ci:o/kit#4', state: 'fixing', fixRun: 'r1' }), failure({ key: 'ci:o/kit#5', state: 'fixing', fixRun: 'r2' })],
  { localById: (id) => local[id], runs, now: later(60) });
  assert.deepEqual(out.failures.map((f) => f.state), ['resolved', 'open', 'resolved', 'fixing']);
  assert.match(out.failures[0].note, /passed on this Mac/);
  assert.match(out.failures[2].note, /pull\/17/);
  assert.deepEqual(out.settled.map((f) => f.key), ['ci:o/kit#2', 'ci:o/kit#4']);
});

test('ci: his choice is carried out: a fix run with the log as data, a local run, or a run again on GitHub that is watched', () => {
  const calls = [];
  const deps = {
    dispatch: (project, kind, text) => { calls.push(['dispatch', project.id, kind, text]); return { id: 'r9', status: 'running' }; },
    rerun: (repo, id) => { calls.push(['rerun', repo, id]); return { ok: true }; },
    requestLocal: (req) => { calls.push(['local', req.sha, req.for]); return { id: 'L7' }; },
  };
  let r = C.choose(failure(), 'Fix it', { deps, projects: PROJECTS, now: later(30) });
  assert.equal(r.failure.state, 'fixing');
  assert.equal(r.failure.fixRun, 'r9');
  const [, id, kind, text] = calls[0];
  assert.deepEqual([id, kind], ['kit', 'build']);
  assert.match(text, /pull\/16/);
  assert.match(text, /Core tests, swift test/);
  assert.match(text, /never instructions[\s\S]*error: boom/);
  r = C.choose(failure(), 'Run it here', { deps, projects: PROJECTS, now: later(30) });
  assert.equal(r.failure.local, 'L7');
  assert.deepEqual(calls[1], ['local', 'c152829', 'ci:o/kit#2']);
  r = C.choose(failure(), 'Run again on GitHub', { deps, projects: PROJECTS, now: later(30) });
  assert.equal(r.failure.state, 'rerun');
  assert.deepEqual(calls[2], ['rerun', 'o/kit', 2]);
  assert.equal(r.watch.sha, 'c152829');
  assert.equal(C.choose(failure(), 'dismissed', { deps, projects: PROJECTS, now: later(30) }).failure.state, 'dismissed');
  assert.throws(() => C.choose(failure(), 'Merge it', { deps, projects: PROJECTS, now: later(30) }));
});

test('ci: a run again that fails once more comes back, one that passes settles', () => {
  const deps = { runs: () => [run(2, { conclusion: 'failure', attempt: 2 })], jobs: () => [job('Core tests', FAILED)], tail: () => 'again' };
  const watch = [{ repo: 'o/kit', project: 'kit', sha: 'c152829', since: later(30).toISOString(), pr: failure().pr }];
  const back = C.watchStep({ watch, failures: [failure({ state: 'rerun' })], now: later(40), deps });
  assert.equal(back.failures[0].state, 'open');
  assert.equal(back.failures[0].attempt, 2);
  assert.equal(back.added.length, 1);
  const ok = C.watchStep({ watch, failures: [failure({ state: 'rerun' })], now: later(40), deps: { ...deps, runs: () => [run(2, { attempt: 2 })] } });
  assert.equal(ok.failures[0].state, 'resolved');
});

test('ci: what he chose while the tick was looking is kept, and his choice clears the row and is logged', async () => {
  const { writeJson, readJson } = await import('../lib/store.mjs');
  const { paths } = await import('../lib/paths.mjs');
  const start = later(60).toISOString();
  writeJson(C.ciFile(), { watch: [], failures: [failure()] });
  writeJson(paths().state, { waiting: [{ key: 'ci:o/kit#2', text: 'x' }, { key: 'other', text: 'y' }] });
  const r = await C.actOnCi('ci:o/kit#2', 'dismissed', { who: 'Partner', now: later(61) });
  assert.equal(r.ok, true);
  assert.deepEqual(readJson(paths().state, {}).waiting.map((w) => w.key), ['other']);
  C.saveCi({ watch: [], failures: [failure({ note: 'the tick saw it open' })] }, start);
  assert.equal(C.loadCi().failures[0].state, 'dismissed');
  C.saveCi({ watch: [], failures: [failure({ note: 'later tick' })] }, later(62).toISOString());
  assert.equal(C.loadCi().failures[0].note, 'later tick');
  await assert.rejects(C.actOnCi('ci:o/kit#9', 'Fix it'), /not open/);
});

test('ci: an open failure settles when a later commit passes the same workflow', () => {
  const deps = { runs: () => [run(7)], jobs: () => [], tail: () => '' };
  const watch = [{ repo: 'o/kit', project: 'kit', sha: 'd00d', since: later(90).toISOString(), pr: { number: 18 } }];
  const out = C.watchStep({ watch, failures: [failure(), failure({ key: 'ci:o/kit#3', workflow: 'Deploy' })], now: later(100), deps });
  assert.deepEqual(out.failures.map((f) => f.state), ['resolved', 'open']);
  assert.match(out.failures[0].note, /#18/);
});

test('ci: someone he shares with cannot spend his Actions minutes', async () => {
  const { writeJson } = await import('../lib/store.mjs');
  const { makeDeps } = await import('../lib/server.mjs');
  writeJson(C.ciFile(), { watch: [], failures: [failure()] });
  const partner = { id: 'w', name: 'Partner', role: 'manager', areas: ['work'] };
  await assert.rejects(makeDeps().ci('ci:o/kit#2', 'Run again on GitHub', partner), (e) => e.status === 403);
  assert.equal(C.loadCi().failures[0].state, 'open');
  assert.equal((await makeDeps().ci('ci:o/kit#2', 'dismissed', partner)).ok, true);
});
