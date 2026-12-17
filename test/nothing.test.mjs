import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Autopilot skips a batch where its last one found nothing to build, until he gives it something new.
process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-nothing-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const T = await import('../lib/tick.mjs');
const G = await import('../lib/github.mjs');
const A = await import('../lib/asks.mjs');
const R = await import('../lib/report.mjs');
const Plan = await import('../lib/plan.mjs');
const { dispatch } = await import('../lib/dispatch.mjs');
const { waitingArea } = await import('../lib/areas.mjs');
const { loadModels } = await import('../lib/router.mjs');
const { writeJson } = await import('../lib/store.mjs');
const { paths } = await import('../lib/paths.mjs');

const inkwell = { id: 'inkwell', name: 'Inkwell', kind: 'code', repo: 'me/inkwell', path: process.env.MARSHAL_HOME, active: true, autopilot: true };
const projects = [inkwell];
const caps = loadModels();
const markedAt = new Date('2026-12-16T21:26:05.187Z'); // 3:26 PM CT: the batch that found nothing
const now = new Date('2026-12-17T18:00:00Z'); // noon CT the next day
const run = (o) => ({ id: 'b1', project: 'inkwell', kind: 'build', model: 'opus', auto: true, status: 'done', prUrl: null,
  instruction: 'Next batch', startedAt: '2026-12-16T21:20:49Z', endedAt: markedAt.toISOString(), ...o });
// His open issues as GitHub gives them: the number and when he last touched each.
const issues = [{ number: 3, touchedAt: '2026-10-22T02:34:13Z' }, { number: 51, touchedAt: '2026-10-19T22:56:02Z' },
  { number: 53, touchedAt: '2026-10-18T02:31:23Z' }];
const marks = { inkwell: { run: 'b1', at: markedAt.toISOString(), issues: [3, 51, 53] } };
const merged = { repo: 'me/inkwell', number: 140, url: 'https://github.com/me/inkwell/pull/140', mergedAt: '2026-12-17T17:55:00Z' };
const decide = (o = {}) => T.decideAutopilot({ merged: [merged], seenMerged: [], projects, runs: [], caps, ci: null,
  weekRuns: { fable: 0, opus: 0 }, now, marks, issuesOf: () => issues, clearedOf: () => [], ...o });

// ---------- what the batch found ----------

test('the outcome comes from the status the run reported, never from its words', () => {
  const rec = T.reconcileRuns([run({ status: 'running', endedAt: undefined })], [],
    () => ({ status: 'nothing', pr_url: null, summary: 'Opened a PR for everything' }), now);
  assert.equal(rec.finished[0].nothing, true);
  assert.equal(T.foundNothing(rec.finished[0]), true);
  assert.equal(T.foundNothing(run({ status: 'blocked' })), true);
  assert.equal(T.foundNothing(run({ summary: 'Nothing to build', prUrl: 'https://github.com/me/inkwell/pull/9' })), false);
  assert.equal(T.foundNothing(run({ status: 'failed' })), false);
  assert.equal(T.foundNothing(run({ status: 'ended' })), false);
  assert.equal(T.foundNothing(run({ auto: false })), false);
});

test('a batch that found nothing leaves a mark with his open issues; a later batch with a PR removes it', () => {
  const m = T.markBatch({}, run({ nothing: true }), issues, markedAt);
  assert.deepEqual(m, marks);
  assert.equal(T.markBatch({}, run({ status: 'blocked' }), null, markedAt).inkwell.issues, null, 'GitHub silent: no list, still a mark');
  assert.equal(T.markBatch(m, run({ status: 'failed' }), issues, now), m);
  assert.equal(T.markBatch(m, run({ status: 'ended' }), issues, now), m);
  // What he sends or approves looked at one thing, not at every issue: it neither sets nor removes the mark.
  assert.equal(T.markBatch(m, run({ auto: false }), issues, now), m);
  assert.equal(T.markBatch(m, run({ auto: false, prUrl: 'https://github.com/me/inkwell/pull/9' }), issues, now), m);
  assert.deepEqual(T.markBatch(m, run({ prUrl: 'https://github.com/me/inkwell/pull/9' }), issues, now), {});
});

test('marks kept on runs before 0.7.1 carry over', () => {
  const old = [run({ id: 'a1', endedAt: '2026-12-16T19:56:27Z' }), run({ id: 'a2', nothing: true, seenIssues: [3, 51] }),
    run({ id: 'o1', project: 'weekly', prUrl: 'https://github.com/me/168/pull/72' })];
  assert.deepEqual(T.marksFromRuns(old), { inkwell: { run: 'a2', at: markedAt.toISOString(), issues: [3, 51] } });
  assert.deepEqual(T.marksFromRuns([run({ id: 'a1' })]).inkwell.issues, null);
  assert.deepEqual(T.marksFromRuns([run({ id: 'a1' }), run({ id: 'a3', prUrl: 'https://github.com/me/inkwell/pull/9', endedAt: now.toISOString() })]), {});
});

// ---------- the skip ----------

test('a merge where every open issue still waits on him starts no batch and shows one quiet line', () => {
  const d = decide();
  assert.deepEqual(d.start, []);
  assert.deepEqual(d.refused, []);
  assert.deepEqual(d.held, []);
  assert.equal(d.skipped.length, 1);
  assert.equal(d.skipped[0].why, 'waiting on you');
  const line = T.skipLine(d.skipped[0], now);
  assert.equal(line.text, 'Inkwell: waiting on you, nothing to build');
  assert.equal(line.key, 'skip:inkwell:2026-12-17');
  assert.equal(line.batch, true);
  assert.equal(waitingArea(line), 'work');
  assert.match(line.more, /pull\/140/);
  assert.match(line.more, /Dec 16, 3:26 PM CT/);
  // No phone ping, not in the evening report, not on the board a voice assistant reads.
  assert.deepEqual(T.duePings([line], { notified: [] }, now).keys, []);
  assert.deepEqual(R.eveningReport({ runs: [], entries: [], waiting: [line], projects, now }).sections.needs, []);
  assert.deepEqual(T.boardModel({ projects, runs: [], waiting: [line], usage: {}, ci: null, auth: null, now }).waiting, []);
});

test('no open issues at all skips the batch too; GitHub silent starts it', () => {
  const d = decide({ marks: {}, issuesOf: () => [] });
  assert.equal(d.skipped[0].why, 'no open issues');
  assert.equal(T.skipLine(d.skipped[0], now).text, 'Inkwell: no open issues, nothing to build');
  assert.equal(decide({ issuesOf: () => null }).start.length, 1);
  assert.equal(decide({ marks: {} }).start.length, 1, 'no mark: the batch starts');
});

test('a new issue restarts it, and so does one he reopened, edited or commented on', () => {
  assert.equal(decide({ issuesOf: () => [...issues, { number: 140, touchedAt: '2026-12-17T17:00:00Z' }] }).start.length, 1);
  // Open now, not open when the batch looked: reopened.
  assert.equal(decide({ issuesOf: () => [...issues, { number: 12, touchedAt: '2026-09-01T00:00:00Z' }] }).start.length, 1);
  // Edited or commented on after the batch looked.
  assert.equal(decide({ issuesOf: () => [issues[0], { number: 51, touchedAt: '2026-12-17T15:10:00Z' }, issues[2]] }).start.length, 1);
  // One that was closed since changes nothing.
  assert.equal(decide({ issuesOf: () => issues.slice(0, 2) }).skipped.length, 1);
  // Without the list from then, only his touches count.
  assert.equal(decide({ marks: { inkwell: { ...marks.inkwell, issues: null } } }).skipped.length, 1);
});

test('a cleared blocker restarts it: an answer, done or drop, or a run he cleared; a pick Marshal took does not', () => {
  assert.equal(decide({ clearedOf: () => ['2026-12-16T20:00:00Z'] }).skipped.length, 1, 'cleared before the batch looked');
  const asked = run({ waitingOn: [{ ask: 'Register the Google app for sign-in?', kind: 'do' },
    { ask: 'Which tablet first?', kind: 'decide', options: ['reMarkable', 'Boox'], recommend: 0, undoable: true }] });
  writeJson(paths().runs, [asked]);
  const cleared = (runs = [asked]) => (id) => T.clearedAt(id, runs, A.loadSettled());
  A.settle('run:b1:1', { how: 'answered', answer: 'reMarkable', auto: true }, new Date('2026-12-17T16:00:00Z'));
  assert.equal(decide({ clearedOf: cleared() }).skipped.length, 1, 'Marshal took its own pick for him');
  A.settle('run:b1:0', { how: 'done', by: 'Sam' }, new Date('2026-12-17T16:05:00Z'));
  assert.equal(decide({ clearedOf: cleared() }).start.length, 1, 'he did what the agent waited for');
  // Clearing a run that waited on him from his list counts; clearing one that asked nothing does not.
  const acked = run({ id: 'b2', waitingOn: [{ ask: 'Share the export', kind: 'do' }], acked: true, ackedAt: '2026-12-17T16:10:00Z' });
  assert.deepEqual(T.clearedAt('inkwell', [acked, run({ id: 'b3', acked: true, ackedAt: '2026-12-17T16:20:00Z' })], []), ['2026-12-17T16:10:00Z']);
  assert.deepEqual(T.clearedAt('other', [acked], A.loadSettled()), []);
});

test('what he sends or approves always runs, even where autopilot skips', () => {
  writeJson(paths().state, { nothingToBuild: marks });
  assert.equal(decide().skipped.length, 1);
  const runner = () => 'backgrounded · abc12345 · marshal\n';
  // Sent from the console, the CLI or the inbox, or his answers going back: straight to dispatch.
  const sent = dispatch(inkwell, 'build', 'fix the login color', { runner, weekRuns: { fable: 0, opus: 0 }, now });
  assert.equal(sent.status, 'running');
  assert.equal(sent.auto, false);
  // A task he approved in the morning plan.
  const day = '2026-12-17';
  writeJson(join(paths().plans, `${day}.json`), { day, tasks: [{ n: 1, project: 'inkwell', kind: 'build', instruction: 'Do it',
    status: 'queued', issueUrl: 'https://github.com/me/inkwell/issues/141' }] });
  const started = Plan.startQueued(day, { dispatch: (p, k, i, o) => dispatch(p, k, i, { ...o, runner }), readRuns: () => [], now, max: 4, projects });
  assert.equal(started.length, 1);
  assert.equal(started[0].run.status, 'running');
});

// ---------- reading GitHub ----------

test('his touches come from his own issues: his edits, comments and events count, others\' do not', () => {
  const raw = { data: { viewer: { login: 'me' }, repository: { issues: { nodes: [
    { number: 3, createdAt: '2026-10-01T00:00:00Z', author: { login: 'me' }, lastEditedAt: '2026-12-17T10:00:00Z', editor: { login: 'bot' },
      comments: { nodes: [{ createdAt: '2026-11-01T00:00:00Z', author: { login: 'me' }, lastEditedAt: null, editor: null },
        { createdAt: '2026-12-17T11:00:00Z', author: { login: 'someone' } }] },
      timelineItems: { nodes: [{ createdAt: '2026-10-02T00:00:00Z', actor: { login: 'me' } }, {}] } },
    { number: 4, createdAt: '2026-10-01T00:00:00Z', author: { login: 'me' }, lastEditedAt: null, editor: null,
      comments: { nodes: [] }, timelineItems: { nodes: [{ createdAt: '2026-12-17T12:00:00Z', actor: { login: 'me' } }] } },
    { number: 5, createdAt: '2026-12-17T12:00:00Z', author: { login: 'someone' }, comments: { nodes: [] }, timelineItems: { nodes: [] } },
  ] } } } };
  assert.deepEqual(G.issueTouches(raw), [{ number: 3, touchedAt: '2026-11-01T00:00:00Z' }, { number: 4, touchedAt: '2026-12-17T12:00:00Z' }]);
  assert.equal(G.issueTouches({ errors: [{ message: 'Could not resolve to a Repository' }] }), null);
});

test('a run he cleared keeps when he cleared it, also when he did it during a check', async () => {
  const { spawnSync } = await import('node:child_process');
  const { readJson } = await import('../lib/store.mjs');
  const merged2 = T.mergeRuns([run({ acked: true, ackedAt: '2026-12-17T16:10:00Z' })], [run({})]);
  assert.equal(merged2[0].ackedAt, '2026-12-17T16:10:00Z');
  writeJson(paths().runs, [run({ id: 'k1', waitingOn: [{ ask: 'x', kind: 'do' }] })]);
  const bin = join(import.meta.dirname, '..', 'bin', 'marshal.mjs');
  const r = spawnSync('node', [bin, 'ack', 'k1'], { encoding: 'utf8', env: { ...process.env } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(readJson(paths().runs, [])[0].ackedAt);
});
