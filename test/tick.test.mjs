import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { reconcileRuns, computeWaiting, decideAutopilot, mergeOpenPrs, newKeys, weekRunCounts, boardModel, hashOf } =
  await import('../lib/tick.mjs');
const { loadProjects } = await import('../lib/registry.mjs');
const { loadModels } = await import('../lib/router.mjs');

const now = new Date('2026-12-16T18:00:00Z');
const run = (o) => ({ id: 'r1', project: 'shop', kind: 'build', model: 'opus', auto: false,
  startedAt: '2026-12-16T17:00:00Z', status: 'running', bgId: 'aaaa1111', ...o });
const pr = (n, repo = 'someone/shop', o = {}) => ({ repo, number: n, title: `PR ${n}`,
  url: `https://github.com/${repo}/pull/${n}`, draft: false, branch: 'b', checks: 'pass', mergedAt: null, ...o });

test('reconcileRuns: a written result finishes the run with its fields', () => {
  const result = { status: 'done', pr_url: 'https://github.com/someone/shop/pull/9', waiting_on: [], summary: 'S' };
  const { runs, finished } = reconcileRuns([run()], [{ bgId: 'aaaa1111', state: 'done' }], () => result, now);
  assert.equal(runs[0].status, 'done');
  assert.equal(runs[0].prUrl, 'https://github.com/someone/shop/pull/9');
  assert.equal(finished.length, 1);
});

test('reconcileRuns: a vanished session without a result ends the run once', () => {
  const first = reconcileRuns([run()], [], () => null, now);
  assert.equal(first.runs[0].status, 'ended');
  const again = reconcileRuns(first.runs, [], () => null, now);
  assert.equal(again.finished.length, 0);
});

test('reconcileRuns: a done session without a result ends the run; a live one keeps running', () => {
  assert.equal(reconcileRuns([run()], [{ bgId: 'aaaa1111', state: 'done' }], () => null, now).runs[0].status, 'ended');
  assert.equal(reconcileRuns([run()], [{ bgId: 'aaaa1111', state: 'running' }], () => null, now).runs[0].status, 'running');
});

test('reconcileRuns: unreadable session list changes nothing', () => {
  const { runs, finished } = reconcileRuns([run()], null, () => null, now);
  assert.equal(runs[0].status, 'running');
  assert.equal(finished.length, 0);
});

test('mergeOpenPrs keeps the last known PRs of a repo whose fetch failed', () => {
  const prev = [pr(1), pr(2, 'someone/website')];
  const fresh = [pr(3, 'someone/website')];
  const out = mergeOpenPrs(prev, fresh, ['someone/shop']);
  assert.deepEqual(out.map((p) => p.number).sort(), [1, 3]);
});

test('computeWaiting lists ready PRs, blocked runs, unplaced inbox lines and alerts with keys', () => {
  const w = computeWaiting({
    openPrs: [pr(1), pr(2, 'someone/shop', { draft: true })],
    runs: [run({ status: 'blocked', waitingOn: ['sign in to App Store Connect'], endedAt: '2026-12-16T17:30:00Z' }),
      run({ id: 'r2', status: 'ended', endedAt: '2026-12-16T17:30:00Z' }),
      run({ id: 'r3', status: 'done', waitingOn: [], endedAt: '2026-12-16T17:30:00Z' }),
      run({ id: 'r4', status: 'failed', endedAt: '2026-12-10T17:30:00Z' })],
    inboxLeft: [{ text: 'buy milk', reason: 'not about a project' }],
    alerts: [{ key: 'alert:ci', text: 'CI minutes past 75%' }],
    now,
  });
  const keys = w.map((x) => x.key);
  assert.deepEqual(keys, ['pr:https://github.com/someone/shop/pull/1', 'run:r1:0', 'run:r2', 'inbox:buy milk', 'alert:ci']);
  assert.equal(w[0].url, 'https://github.com/someone/shop/pull/1');
});

test('newKeys returns only keys not notified before', () => {
  assert.deepEqual(newKeys([{ key: 'a' }, { key: 'b' }], ['a']), ['b']);
});

test('decideAutopilot: a merge already seen starts nothing', () => {
  const projects = loadProjects();
  const d = decideAutopilot({ merged: [pr(5, 'someone/shop', { mergedAt: '2026-12-16T17:50:00Z' })],
    seenMerged: ['https://github.com/someone/shop/pull/5'], projects, runs: [], caps: loadModels(),
    ci: { over75: false }, weekRuns: { fable: 0, opus: 0 }, now });
  assert.deepEqual(d.start, []);
});

test('decideAutopilot: two merges in one project start one run; non-autopilot projects start none', () => {
  const projects = loadProjects();
  const merged = [pr(5, 'someone/shop', { mergedAt: '2026-12-16T17:50:00Z' }),
    pr(6, 'someone/shop', { mergedAt: '2026-12-16T17:55:00Z' }),
    pr(7, 'someone/website', { mergedAt: '2026-12-16T17:55:00Z' })];
  const d = decideAutopilot({ merged, seenMerged: [], projects, runs: [], caps: loadModels(),
    ci: { over75: false }, weekRuns: { fable: 0, opus: 0 }, now });
  assert.deepEqual(d.start.map((s) => [s.project.id, s.pr.number]), [['shop', 6]]);
  assert.deepEqual(d.refused.map((r) => [r.project.id, r.reason]), [['website', 'autopilot off']]);
});

test('weekRunCounts counts the last 7 days of runs by tier', () => {
  const runs = [run({ model: 'fable' }), run({ model: 'opus' }), run({ model: 'sonnet' }), run({ model: 'opus', startedAt: '2026-12-01T00:00:00Z' })];
  assert.deepEqual(weekRunCounts(runs, now), { fable: 1, sonnet: 1, opus: 1, haiku: 0 });
});

test('board hash ignores the generated time but changes with content', () => {
  const projects = loadProjects();
  const a = boardModel({ projects, runs: [], waiting: [], usage: {}, ci: null, now });
  const b = boardModel({ projects, runs: [], waiting: [], usage: {}, ci: null, now: new Date('2026-12-16T19:00:00Z') });
  const c = boardModel({ projects, runs: [], waiting: [{ key: 'x', text: 'x' }], usage: {}, ci: null, now });
  assert.equal(hashOf(a), hashOf(b));
  assert.notEqual(hashOf(a), hashOf(c));
});

test('advanceMergeCheck keeps the old mark when any repo failed, and records seen merges either way', async () => {
  const { advanceMergeCheck } = await import('../lib/tick.mjs');
  const s = { lastMergeCheck: '2026-12-16T10:00:00Z', seenMerged: ['a'] };
  advanceMergeCheck(s, new Set(['a', 'b']), ['someone/shop'], now);
  assert.equal(s.lastMergeCheck, '2026-12-16T10:00:00Z');
  assert.deepEqual(s.seenMerged, ['a', 'b']);
  advanceMergeCheck(s, new Set(['a', 'b']), [], now);
  assert.equal(s.lastMergeCheck, now.toISOString());
});

// ---------- review fixes ----------

test('mergeRuns keeps a run another process added mid-tick and an ack set mid-tick', async () => {
  const { mergeRuns } = await import('../lib/tick.mjs');
  const mine = [run({ id: 'a', status: 'done' }), run({ id: 'b' })];
  const disk = [run({ id: 'a', status: 'running', acked: true }), run({ id: 'b' }), run({ id: 'c' })];
  const out = mergeRuns(disk, mine);
  assert.deepEqual(out.map((r) => r.id), ['a', 'b', 'c']);
  assert.equal(out[0].status, 'done');
  assert.equal(out[0].acked, true);
});

test('settleNotified keeps unsent items un-notified so they ping on a later tick', async () => {
  const { settleNotified } = await import('../lib/tick.mjs');
  const waiting = [{ key: 'old' }, { key: 'new' }];
  assert.deepEqual(settleNotified(waiting, ['new'], true), ['old', 'new']);
  assert.deepEqual(settleNotified(waiting, ['new'], false), ['old']);
});

test('a failed triage call is retried, and only reported after 3 tries', async () => {
  const { needsTriage, failedTriage } = await import('../lib/tick.mjs');
  assert.equal(needsTriage(undefined), true);
  let e = failedTriage(undefined, 'sp: fix it', now);
  assert.equal(e.left, null);
  assert.equal(needsTriage(e), true);
  e = failedTriage(failedTriage(e, 'sp: fix it', now), 'sp: fix it', now);
  assert.equal(e.tries, 3);
  assert.equal(needsTriage(e), false);
  assert.match(e.left.reason, /could not sort/);
  assert.equal(needsTriage({ at: 'x', left: { text: 't', reason: 'no project fits' } }), false);
});

test('decideAutopilot holds a merge refused because a run is still going, and starts it next time', () => {
  const projects = loadProjects();
  const caps = loadModels();
  const m = pr(5, 'someone/shop', { mergedAt: '2026-12-16T17:30:00Z' });
  const busy = [run({ id: 'x', startedAt: '2026-12-16T17:50:00Z' })];
  const a = decideAutopilot({ merged: [m], seenMerged: [], held: [], projects, runs: busy, caps, ci: null,
    weekRuns: { opus: 0 }, now });
  assert.equal(a.start.length, 0);
  assert.deepEqual(a.held.map((h) => h.url), [m.url]);
  const b = decideAutopilot({ merged: [], seenMerged: [m.url], held: a.held, projects,
    runs: [run({ id: 'x', status: 'done', endedAt: now.toISOString() })], caps, ci: null, weekRuns: { opus: 0 }, now });
  assert.deepEqual(b.start.map((s) => s.pr.url), [m.url]);
  assert.equal(b.held.length, 0);
});

test('decideAutopilot drops a held merge after 24 hours', () => {
  const m = pr(6, 'someone/shop', { mergedAt: '2026-12-15T10:00:00Z' });
  const d = decideAutopilot({ merged: [], seenMerged: [m.url], held: [m], projects: loadProjects(), runs: [],
    caps: loadModels(), ci: null, weekRuns: { opus: 0 }, now });
  assert.equal(d.start.length, 0);
  assert.equal(d.held.length, 0);
});

test('a run going for over 6 hours shows as waiting; a late result still finishes an ended run', () => {
  const stuck = run({ id: 's', startedAt: '2026-12-16T11:00:00Z' });
  const w = computeWaiting({ openPrs: [], runs: [stuck], inboxLeft: [], alerts: [], now });
  assert.equal(w.length, 1);
  assert.equal(w[0].key, 'run:s:stuck');
  assert.match(w[0].more, /claude attach aaaa1111/);
  const ended = run({ id: 'e', status: 'ended', endedAt: '2026-12-16T17:00:00Z' });
  const r = reconcileRuns([ended], [], () => ({ status: 'done', pr_url: null, waiting_on: [], summary: 'late' }), now);
  assert.equal(r.runs[0].status, 'done');
  assert.equal(r.finished.length, 1);
});

test('takeLock: one owner at a time, stale after 30 minutes, released only by its owner', async () => {
  const { takeLock, releaseLock } = await import('../lib/tick.mjs');
  const { utimesSync, existsSync: ex } = await import('node:fs');
  const f = join(process.env.MARSHAL_HOME, 'lock-owner');
  const t1 = takeLock(f);
  assert.ok(t1);
  assert.equal(takeLock(f), null);
  const old = new Date(Date.now() - 20 * 60_000);
  utimesSync(f, old, old);
  assert.equal(takeLock(f), null);
  const older = new Date(Date.now() - 31 * 60_000);
  utimesSync(f, older, older);
  const t2 = takeLock(f);
  assert.ok(t2);
  releaseLock(f, t1);
  assert.equal(ex(f), true);
  releaseLock(f, t2);
  assert.equal(ex(f), false);
});

test('Marshal raises an alert after 3 checks in a row with problems, and clears the streak on a clean one', async () => {
  const { nextErrorTicks, blindAlert } = await import('../lib/tick.mjs');
  assert.equal(nextErrorTicks(2, ['gh down']), 3);
  assert.equal(nextErrorTicks(5, []), 0);
  assert.equal(blindAlert(2, ['gh down']), null);
  const a = blindAlert(3, ['gh down']);
  assert.equal(a.key, 'alert:blind');
  assert.match(a.text, /gh down/);
});

test('shouldPublish: on a waiting change, every 10 minutes on any change, and every 30 minutes regardless', async () => {
  const { shouldPublish } = await import('../lib/tick.mjs');
  const st = { boardHash: 'h1', boardAt: '2026-12-16T17:55:00Z', boardWaitingKeys: 'a' };
  assert.equal(shouldPublish({ hash: 'h1', state: st, waitingKeys: 'a', now }), false);
  assert.equal(shouldPublish({ hash: 'h2', state: st, waitingKeys: 'a', now }), false);
  assert.equal(shouldPublish({ hash: 'h2', state: st, waitingKeys: 'a|b', now }), true);
  const st2 = { ...st, boardAt: '2026-12-16T17:20:00Z' };
  assert.equal(shouldPublish({ hash: 'h1', state: st2, waitingKeys: 'a', now }), true);
});

test('the inbox is left alone while it was saved in the last 90 seconds', async () => {
  const { inboxSettled } = await import('../lib/tick.mjs');
  assert.equal(inboxSettled(now.getTime() - 30_000, now), false);
  assert.equal(inboxSettled(now.getTime() - 120_000, now), true);
});

test('held-back alerts stay for the rest of the local day, then drop', async () => {
  const { keepDayAlerts } = await import('../lib/tick.mjs');
  const a = keepDayAlerts([], [{ key: 'alert:cap:sp', text: 'held', url: 'u' }], now);
  assert.equal(a.length, 1);
  assert.equal(keepDayAlerts(a, [], now).length, 1);
  assert.equal(keepDayAlerts(a, [], new Date('2026-12-17T07:00:00Z')).length, 0);
});

// ---------- the CEO in the check ----------

test('ceoStep does nothing before 6:30 AM CT', async () => {
  const { ceoStep } = await import('../lib/tick.mjs');
  let called = 0;
  const state = {};
  const r = await ceoStep({ now: new Date('2026-12-16T12:00:00Z'), state, cfg: {},
    run: () => { called += 1; }, ping: async () => ['macos'] });
  assert.equal(r, null);
  assert.equal(called, 0);
});

test('ceoStep plans once a day, pings the numbered plan once and marks it notified', async () => {
  const { ceoStep } = await import('../lib/tick.mjs');
  const { loadPlan } = await import('../lib/plan.mjs');
  const state = { notified: ['pr:x'] };
  const msgs = [];
  const plan = { day: '2026-12-16', createdAt: now.toISOString(), model: 'fable', summary: 'Launch', weekReview: null,
    tasks: [{ n: 1, project: 'shop', name: 'Shop', kind: 'build', title: 'Fix login', instruction: 'x',
      why: 'y', status: 'proposed' }] };
  const at = new Date('2026-12-16T13:00:00Z');
  const r = await ceoStep({ now: at, state, cfg: {}, run: () => plan, ping: async (m) => (msgs.push(m), ['telegram']) });
  assert.equal(r.tasks.length, 1);
  assert.equal(loadPlan('2026-12-16').summary, 'Launch');
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /1\. Shop: Fix login/);
  assert.deepEqual(state.notified, ['pr:x', 'plan:2026-12-16']);
  assert.deepEqual(state.ceoTries, { day: '2026-12-16', n: 1 });
  assert.equal(await ceoStep({ now: at, state, cfg: {}, run: () => plan, ping: async () => [] }), null);
});

test('ceoStep counts a failed CEO call as a try and lets the error out', async () => {
  const { ceoStep } = await import('../lib/tick.mjs');
  const state = { ceoTries: { day: '2026-12-18', n: 1 } };
  await assert.rejects(ceoStep({ now: new Date('2026-12-18T13:00:00Z'), state, cfg: {},
    run: () => { throw new Error('overloaded'); }, ping: async () => [] }), /overloaded/);
  assert.deepEqual(state.ceoTries, { day: '2026-12-18', n: 2 });
});

test('mergeRuns: a run stopped from the console stays stopped', async () => {
  const { mergeRuns } = await import('../lib/tick.mjs');
  const out = mergeRuns([run({ id: 'a', status: 'stopped', endedAt: 'e', summary: 'Stopped' })], [run({ id: 'a' })]);
  assert.equal(out[0].status, 'stopped');
  assert.equal(out[0].endedAt, 'e');
});

test('ceoStep marks the plan as delivered only when it reached the phone', async () => {
  const { ceoStep } = await import('../lib/tick.mjs');
  const state = {};
  const plan = { day: '2026-12-22', createdAt: 'x', model: 'fable', summary: '', weekReview: null,
    tasks: [{ n: 1, project: 'website', name: 'Website', kind: 'build', title: 'T', instruction: 'I', why: 'W', status: 'proposed' }] };
  await ceoStep({ now: new Date('2026-12-22T13:00:00Z'), state, cfg: {}, run: () => plan, ping: async () => ['macos'],
    wantTelegram: true });
  assert.deepEqual(state.notified || [], []);
});

test('ceoStep keeps tasks approved in a plan that appeared while it was thinking', async () => {
  const { ceoStep } = await import('../lib/tick.mjs');
  const { loadPlan } = await import('../lib/plan.mjs');
  const { writeJson } = await import('../lib/store.mjs');
  const day = '2026-12-23';
  const mk = (n, project, status) => ({ n, project, name: project, kind: 'build', title: `T${n}`, instruction: 'I', why: 'W', status });
  const mine = { day, createdAt: 'x', model: 'fable', summary: 'mine', weekReview: null, tasks: [mk(1, 'website', 'proposed')] };
  const run = () => {
    writeJson(join(process.env.MARSHAL_HOME, 'plans', `${day}.json`), { ...mine, summary: 'other', tasks: [mk(1, 'studio', 'queued')] });
    return mine;
  };
  await ceoStep({ now: new Date('2026-12-23T13:00:00Z'), state: {}, cfg: {}, run, ping: async () => ['telegram'] });
  assert.deepEqual(loadPlan(day).tasks.map((x) => [x.n, x.project, x.status]), [[1, 'studio', 'queued'], [2, 'website', 'proposed']]);
});
