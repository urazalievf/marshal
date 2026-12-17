import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-test-'));
const P = await import('../lib/plan.mjs');
const { withLock } = await import('../lib/store.mjs');
const { loadProjects } = await import('../lib/registry.mjs');
const { writeJson } = await import('../lib/store.mjs');
const fsMod = await import('node:fs');
const require_fs = () => fsMod;

const projects = loadProjects();
const now = new Date('2026-12-16T13:00:00Z'); // 7:00 AM CT
const t = (project, o = {}) => ({ project, kind: 'build', title: `T ${project}`, instruction: 'Do it', why: 'W', ...o });
const raw = (tasks) => ({ summary: 'S', weekReview: null, tasks });

test('normalizePlan keeps only active known projects and allowed kinds, numbered from 1', () => {
  const p = P.normalizePlan(raw([t('shop'), t('atlas'), t('nope'), t('website', { kind: 'deploy' }),
    t('studio', { kind: 'plan' })]), projects, now, 'fable');
  assert.equal(p.day, '2026-12-16');
  assert.equal(p.model, 'fable');
  assert.deepEqual(p.tasks.map((x) => [x.n, x.project, x.kind, x.status]),
    [[1, 'shop', 'build', 'proposed'], [2, 'studio', 'plan', 'proposed']]);
  assert.equal(p.tasks[0].name, 'Shop');
});

test('normalizePlan caps 2 tasks a project and 8 in all, and drops tasks without words', () => {
  const many = ['shop', 'shop', 'shop', 'website', 'studio', 'inkwell', 'playlog',
    'coach', 'marshal', 'ledger', 'weekly'].map((id) => t(id));
  const p = P.normalizePlan(raw([t('website', { instruction: '' }), ...many]), projects, now, 'fable');
  assert.equal(p.tasks.length, 8);
  assert.equal(p.tasks.filter((x) => x.project === 'shop').length, 2);
  assert.equal(P.normalizePlan(raw('junk'), projects, now, 'fable').tasks.length, 0);
});

test('replan keeps approved, started and skipped tasks and numbers new ones after them', () => {
  const prev = P.normalizePlan(raw([t('shop'), t('website'), t('studio')]), projects, now, 'fable');
  prev.tasks[0].status = 'queued';
  prev.tasks[2].status = 'skipped';
  const next = P.normalizePlan(raw([t('inkwell'), t('marshal')]), projects, now, 'opus');
  const r = P.replan(prev, next);
  assert.deepEqual(r.tasks.map((x) => [x.n, x.project, x.status]),
    [[1, 'shop', 'queued'], [3, 'studio', 'skipped'], [4, 'inkwell', 'proposed'], [5, 'marshal', 'proposed']]);
  assert.equal(r.model, 'opus');
  assert.equal(P.replan(null, next), next);
});

test('ceoDue: from 6:30 AM CT when there is no plan, at most 3 tries a day', () => {
  assert.equal(P.ceoDue(new Date('2026-12-16T12:20:00Z'), null, 0), false); // 6:20 AM CT
  assert.equal(P.ceoDue(new Date('2026-12-16T12:30:00Z'), null, 0), true);
  assert.equal(P.ceoDue(now, { tasks: [] }, 0), false);
  assert.equal(P.ceoDue(now, null, 3), false);
});

test('skipTasks and selectProposed touch only proposed tasks', () => {
  const p = P.normalizePlan(raw([t('shop'), t('website'), t('studio')]), projects, now, 'fable');
  p.tasks[1].status = 'started';
  assert.deepEqual(P.selectProposed(p, 'all').map((x) => x.n), [1, 3]);
  assert.deepEqual(P.selectProposed(p, [2, 3]).map((x) => x.n), [3]);
  P.skipTasks(p, [1, 2]);
  assert.deepEqual(p.tasks.map((x) => x.status), ['skipped', 'started', 'proposed']);
});

test('editTask changes a proposed task only, with an allowed kind', () => {
  const p = P.normalizePlan(raw([t('shop'), t('website')]), projects, now, 'fable');
  assert.equal(P.editTask(p, 1, { title: 'New', instruction: 'Better', kind: 'review' }), true);
  assert.deepEqual([p.tasks[0].title, p.tasks[0].instruction, p.tasks[0].kind], ['New', 'Better', 'review']);
  assert.equal(P.editTask(p, 2, { kind: 'deploy' }), false);
  p.tasks[1].status = 'queued';
  assert.equal(P.editTask(p, 2, { title: 'x' }), false);
});

test('pickToStart fills free slots, one per project, ignoring stuck runs', () => {
  const p = P.normalizePlan(raw([t('shop'), t('shop', { title: 'second' }), t('website'), t('studio'),
    t('inkwell')]), projects, now, 'fable');
  for (const x of p.tasks) x.status = 'queued';
  const running = (project, startedAt = '2026-12-16T12:50:00Z') => ({ project, status: 'running', startedAt });
  const picks = P.pickToStart(p, [running('marshal'), running('coach'), running('website'),
    running('playlog', '2026-12-16T01:00:00Z')], 4, now);
  assert.deepEqual(picks.map((x) => x.n), [1]);
  assert.deepEqual(P.pickToStart(p, [], 4, now).map((x) => x.n), [1, 3, 4, 5]);
});

test('planWaiting asks for approval only while tasks are proposed; planMessage numbers them', () => {
  const p = P.normalizePlan(raw([t('shop'), t('website')]), projects, now, 'fable');
  assert.deepEqual(P.planWaiting(p), { key: 'plan:2026-12-16', text: "Today's plan: 2 tasks to approve",
    url: 'http://localhost:4100' });
  const m = P.planMessage(p, 'http://localhost:4100');
  assert.match(m, /1\. Shop: T shop/);
  assert.match(m, /"go"/);
  for (const x of p.tasks) x.status = 'skipped';
  assert.equal(P.planWaiting(p), null);
});

test('approveTasks opens an issue then queues; a failed issue leaves the task proposed with the error', () => {
  const p = P.normalizePlan(raw([t('shop'), t('website'), t('book', { kind: 'plan' })]), projects, now, 'fable');
  writeJson(join(process.env.MARSHAL_HOME, 'plans', `${p.day}.json`), p);
  const createIssue = (repo, title) => {
    if (repo === 'someone/website') throw new Error('gh: no access');
    return `https://github.com/${repo}/issues/7`;
  };
  const r = P.approveTasks(p.day, 'all', { createIssue });
  assert.deepEqual(r.approved, [1, 3]);
  assert.deepEqual(r.failed.map((x) => x.n), [2]);
  const after = P.loadPlan(p.day);
  assert.deepEqual(after.tasks.map((x) => x.status), ['queued', 'proposed', 'queued']);
  assert.equal(after.tasks[0].issueUrl, 'https://github.com/someone/shop/issues/7');
  assert.match(after.tasks[1].error, /no access/);
  assert.equal(after.tasks[2].issueUrl, undefined);
});

test('startQueued starts each queued task once, even when called twice', () => {
  const day = '2026-12-17';
  const p = { ...P.normalizePlan(raw([t('shop'), t('website')]), projects, now, 'fable'), day };
  p.tasks[0].status = 'queued';
  p.tasks[0].issueUrl = 'https://github.com/someone/shop/issues/7';
  p.tasks[1].status = 'queued';
  writeJson(join(process.env.MARSHAL_HOME, 'plans', `${day}.json`), p);
  const runs = [];
  const calls = [];
  const dispatch = (project, kind, instruction) => {
    calls.push([project.id, kind, instruction]);
    const run = { id: `r${calls.length}`, project: project.id, status: 'running', startedAt: now.toISOString() };
    runs.push(run);
    return run;
  };
  P.startQueued(day, { dispatch, readRuns: () => runs, now, max: 4 });
  P.startQueued(day, { dispatch, readRuns: () => runs, now, max: 4 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0][2], 'Do https://github.com/someone/shop/issues/7: Do it');
  assert.deepEqual(P.loadPlan(day).tasks.map((x) => [x.status, x.runId]), [['started', 'r1'], ['started', 'r2']]);
});

// ---------- review fixes ----------

test('mergePlan re-reads under the lock, so an approval made while the CEO was thinking survives', () => {
  const day = '2026-12-18';
  const at = new Date('2026-12-18T13:00:00Z');
  const first = P.normalizePlan(raw([t('shop'), t('website')]), projects, at, 'fable');
  writeJson(join(process.env.MARSHAL_HOME, 'plans', `${day}.json`), { ...first, tasks: first.tasks.map((x) =>
    (x.n === 1 ? { ...x, status: 'queued', issueUrl: 'https://github.com/someone/shop/issues/9' } : x)) });
  P.mergePlan(P.normalizePlan(raw([t('studio')]), projects, at, 'fable'));
  assert.deepEqual(P.loadPlan(day).tasks.map((x) => [x.n, x.project, x.status]),
    [[1, 'shop', 'queued'], [3, 'studio', 'proposed']]);
});

test('skipped tasks do not use up the day\'s 8 slots', () => {
  const prev = P.normalizePlan(raw(['shop', 'shop', 'website', 'website', 'studio', 'studio',
    'inkwell', 'inkwell'].map((id) => t(id))), projects, now, 'fable');
  for (const x of prev.tasks) x.status = 'skipped';
  const next = P.normalizePlan(raw([t('marshal'), t('coach'), t('playlog')]), projects, now, 'fable');
  assert.equal(P.replan(prev, next).tasks.filter((x) => x.status === 'proposed').length, 3);
});

test('withLock removes only its own lock', () => {
  const { writeFileSync, existsSync } = require_fs();
  const f = join(process.env.MARSHAL_HOME, 'own.lock');
  withLock(f, () => writeFileSync(f, 'someone-else'));
  assert.equal(existsSync(f), true);
});

test('a dispatch that throws leaves its task queued with the error; tasks already started stay started', () => {
  const day = '2026-12-19';
  const p = { ...P.normalizePlan(raw([t('shop'), t('website')]), projects, now, 'fable'), day };
  for (const x of p.tasks) x.status = 'queued';
  writeJson(join(process.env.MARSHAL_HOME, 'plans', `${day}.json`), p);
  const dispatch = (project) => {
    if (project.id === 'website') throw new Error('claude not found');
    return { id: 'r1', project: project.id, status: 'running', startedAt: now.toISOString() };
  };
  P.startQueued(day, { dispatch, readRuns: () => [], now, max: 4 });
  const after = P.loadPlan(day).tasks;
  assert.deepEqual(after.map((x) => x.status), ['started', 'queued']);
  assert.match(after[1].error, /claude not found/);
});

test('a parked project gets no issue and no agent from the plan', () => {
  const day = '2026-12-20';
  const parked = projects.map((x) => (x.id === 'website' ? { ...x, active: false } : x));
  const p = { ...P.normalizePlan(raw([t('website')]), projects, now, 'fable'), day };
  writeJson(join(process.env.MARSHAL_HOME, 'plans', `${day}.json`), p);
  let issues = 0;
  const r = P.approveTasks(day, 'all', { createIssue: () => { issues += 1; return 'u'; }, projects: parked });
  assert.equal(issues, 0);
  assert.match(r.failed[0].error, /parked/);
  P.updatePlan(day, (plan) => { plan.tasks[0].status = 'queued'; });
  let started = 0;
  P.startQueued(day, { dispatch: () => { started += 1; return { id: 'x', status: 'running' }; }, readRuns: () => [],
    now, max: 4, projects: parked });
  assert.equal(started, 0);
});

test('two processes starting the queue at once start each task once', async () => {
  const { writeFileSync, readFileSync } = require_fs();
  const { spawn } = await import('node:child_process');
  const day = '2026-12-21';
  const p = { ...P.normalizePlan(raw([t('shop'), t('website')]), projects, now, 'fable'), day };
  for (const x of p.tasks) x.status = 'queued';
  writeJson(join(process.env.MARSHAL_HOME, 'plans', `${day}.json`), p);
  const out = join(process.env.MARSHAL_HOME, 'dispatched.txt');
  const script = join(process.env.MARSHAL_HOME, 'race.mjs');
  writeFileSync(script, `import { appendFileSync } from 'node:fs';
const P = await import(${JSON.stringify(new URL('../lib/plan.mjs', import.meta.url).href)});
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
P.startQueued('${day}', { readRuns: () => [], max: 4, dispatch: (project) => {
  sleep(300); appendFileSync(${JSON.stringify(out)}, project.id + '\\n'); return { id: project.id, status: 'running' }; } });
`);
  const run = () => new Promise((res) => spawn(process.execPath, [script], { env: process.env, stdio: 'ignore' }).on('exit', res));
  await Promise.all([run(), run()]);
  assert.deepEqual(readFileSync(out, 'utf8').trim().split('\n').sort(), ['shop', 'website']);
});
