import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-pipe-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { pipelineStep, pipelineWaiting, checkInstruction, fixInstruction } = await import('../lib/pipeline.mjs');
const { reconcileRuns, computeWaiting, settleNotified, newKeys } = await import('../lib/tick.mjs');
const { buildPrompt } = await import('../lib/dispatch.mjs');
const { loadModels } = await import('../lib/router.mjs');

const now = new Date('2026-12-17T18:00:00Z');
const since = '2026-12-17T00:00:00Z';
const URL = 'https://github.com/someone/website/pull/7';
const site = { id: 'website', name: 'Website', kind: 'code', repo: 'someone/website', active: true, autoMerge: true };
const sp = { id: 'shop', name: 'Shop', kind: 'code', repo: 'someone/shop', active: true };
const projects = [site, sp];
const models = loadModels();
const build = (o = {}) => ({ id: 'b1', project: 'website', kind: 'build', model: 'opus', status: 'done', prUrl: URL,
  instruction: 'Show real projects', startedAt: '2026-12-17T10:00:00Z', endedAt: '2026-12-17T11:00:00Z', ...o });
const openPr = (o = {}) => ({ repo: 'someone/website', number: 7, title: 'Real projects', url: URL, draft: false,
  branch: 'marshal-b1', checks: 'pass', head: 'sha1', ...o });

function harness({ view = {}, merge = { ok: true, method: 'merge' }, startOk = true } = {}) {
  const calls = { dispatch: [], merge: [], view: 0 };
  let n = 0;
  const deps = {
    dispatch(project, kind, instruction) {
      calls.dispatch.push({ project: project.id, kind, instruction });
      n += 1;
      return startOk ? { id: `run${n}`, project: project.id, kind, status: 'running', startedAt: now.toISOString() }
        : { id: `run${n}`, project: project.id, kind, status: 'failed', error: 'no sign-in' };
    },
    prView() {
      calls.view += 1;
      return { number: 7, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', headRefOid: 'sha1',
        headRefName: 'marshal-b1', title: 'Real projects', createdAt: '2026-12-17T10:30:00Z', ...view };
    },
    mergePr(url, repo, sha) {
      calls.merge.push({ url, repo, sha });
      return merge;
    },
    log() {},
  };
  return { deps, calls };
}

const step = (o) => pipelineStep({ entries: [], runs: [], openPrs: [openPr()], projects, cfg: {}, models, ci: null,
  weekRuns: { fable: 0, opus: 0, haiku: 0 }, now, since, ...o });

const reviewing = (o = {}) => ({ pr: URL, repo: 'someone/website', number: 7, project: 'website', title: 'Real projects',
  branch: 'marshal-b1', task: 'Show real projects', buildRun: 'b1', round: 1, stage: 'reviewing', reviewRun: 'c1',
  reviewedSha: 'sha1', ownPr: true, createdAt: since, ...o });
const check = (o = {}) => ({ id: 'c1', project: 'website', kind: 'check', status: 'done', verdict: 'pass', findings: [],
  safe: 'Copy and layout only', startedAt: '2026-12-17T12:00:00Z', endedAt: '2026-12-17T12:30:00Z', ...o });

test('a finished build PR starts a check run on the PR head', () => {
  const { deps, calls } = harness();
  const r = step({ runs: [build()], deps });
  assert.equal(calls.dispatch.length, 1);
  assert.equal(calls.dispatch[0].kind, 'check');
  assert.match(calls.dispatch[0].instruction, /pull\/7/);
  assert.equal(r.entries[0].stage, 'reviewing');
  assert.equal(r.entries[0].reviewedSha, 'sha1');
  assert.equal(r.entries[0].round, 1);
  assert.equal(r.started.length, 1);
});

test('runs from before the pipeline, check and fix runs, and runs without a PR start nothing', () => {
  const { deps, calls } = harness();
  step({ runs: [build({ startedAt: '2026-12-16T10:00:00Z' }), build({ id: 'c9', kind: 'check' }),
    build({ id: 'f9', kind: 'fix' }), build({ id: 'x', prUrl: null }), build({ id: 'y', status: 'failed' })], deps });
  assert.equal(calls.dispatch.length, 0);
});

test('a review that could not start goes to needs-you', () => {
  const { deps } = harness({ startOk: false });
  const r = step({ runs: [build()], deps });
  assert.equal(r.entries[0].stage, 'needs');
  assert.match(r.entries[0].reason, /review/i);
});

test('a pass waits while CI is pending', () => {
  const { deps, calls } = harness();
  const r = step({ entries: [reviewing()], runs: [check()], openPrs: [openPr({ checks: 'pending' })], deps });
  assert.equal(r.entries[0].stage, 'ready');
  assert.equal(calls.merge.length, 0);
});

test('a pass with CI passed merges on an auto-merge project, pinned to the reviewed head', () => {
  const { deps, calls } = harness();
  const r = step({ entries: [reviewing()], runs: [check()], deps });
  assert.deepEqual(calls.merge, [{ url: URL, repo: 'someone/website', sha: 'sha1' }]);
  assert.equal(r.entries[0].stage, 'merged');
  assert.equal(r.entries[0].mergedBy, 'marshal');
  assert.equal(r.merged.length, 1);
});

test('a repo without CI merges on the review alone', () => {
  const { deps, calls } = harness();
  step({ entries: [reviewing()], runs: [check()], openPrs: [openPr({ checks: 'none' })], deps });
  assert.equal(calls.merge.length, 1);
});

test('a head that moved after review is reviewed again, and goes to needs-you after the last round', () => {
  const h1 = harness({ view: { headRefOid: 'sha2' } });
  const r1 = step({ entries: [reviewing()], runs: [check()], openPrs: [openPr({ head: 'sha2' })], deps: h1.deps });
  assert.equal(h1.calls.merge.length, 0);
  assert.equal(r1.entries[0].stage, 'reviewing');
  assert.equal(r1.entries[0].round, 2);
  assert.equal(r1.entries[0].reviewedSha, 'sha2');
  const h2 = harness({ view: { headRefOid: 'sha3' } });
  const r2 = step({ entries: [reviewing({ round: 3 })], runs: [check()], openPrs: [openPr({ head: 'sha3' })], deps: h2.deps });
  assert.equal(h2.calls.merge.length, 0);
  assert.equal(r2.entries[0].stage, 'needs');
  assert.match(r2.entries[0].reason, /changed after/i);
});

test('the merge itself is refused when the head moved between the list and the merge', () => {
  const { deps, calls } = harness({ view: { headRefOid: 'sha9' } });
  const r = step({ entries: [reviewing()], runs: [check()], deps });
  assert.equal(calls.merge.length, 0);
  assert.notEqual(r.entries[0].stage, 'merged');
});

test('findings in round 1 start a fix run on the PR branch; after the last round they go to needs-you', () => {
  const findings = ['src/a.js:3 handles null wrong'];
  const h1 = harness();
  const r1 = step({ entries: [reviewing()], runs: [check({ verdict: 'fix', findings })], deps: h1.deps });
  assert.equal(h1.calls.dispatch[0].kind, 'fix');
  assert.match(h1.calls.dispatch[0].instruction, /marshal-b1/);
  assert.match(h1.calls.dispatch[0].instruction, /handles null wrong/);
  assert.equal(r1.entries[0].stage, 'fixing');
  const h2 = harness();
  const r2 = step({ entries: [reviewing({ round: 3 })], runs: [check({ verdict: 'fix', findings })], deps: h2.deps });
  assert.equal(h2.calls.dispatch.length, 0);
  assert.equal(r2.entries[0].stage, 'needs');
  assert.deepEqual(r2.entries[0].findings, findings);
});

test('a finished fix starts the round 2 review; a failed fix goes to needs-you', () => {
  const fixing = reviewing({ stage: 'fixing', fixRun: 'f1', findings: ['x'] });
  const fix = { id: 'f1', project: 'website', kind: 'fix', status: 'done', prUrl: URL, startedAt: since, endedAt: since };
  const h1 = harness({ view: { headRefOid: 'sha2' } });
  const r1 = step({ entries: [fixing], runs: [fix], openPrs: [openPr({ head: 'sha2' })], deps: h1.deps });
  assert.equal(h1.calls.dispatch[0].kind, 'check');
  assert.equal(r1.entries[0].round, 2);
  assert.equal(r1.entries[0].reviewedSha, 'sha2');
  const h2 = harness();
  const r2 = step({ entries: [fixing], runs: [{ ...fix, status: 'failed', summary: 'tests broke' }], deps: h2.deps });
  assert.equal(r2.entries[0].stage, 'needs');
});

test('a review run that ended without a verdict goes to needs-you', () => {
  const { deps } = harness();
  const r = step({ entries: [reviewing()], runs: [check({ status: 'ended', verdict: undefined })], deps });
  assert.equal(r.entries[0].stage, 'needs');
});

test('CI failing after a pass starts a fix and goes to needs-you after the last round', () => {
  const h1 = harness();
  const r1 = step({ entries: [reviewing({ stage: 'ready', safe: 's' })], runs: [], openPrs: [openPr({ checks: 'fail' })],
    deps: h1.deps });
  assert.equal(h1.calls.dispatch[0].kind, 'fix');
  assert.match(h1.calls.dispatch[0].instruction, /CI/);
  assert.equal(r1.entries[0].stage, 'fixing');
  const h2 = harness();
  const r2 = step({ entries: [reviewing({ stage: 'ready', round: 3 })], runs: [], openPrs: [openPr({ checks: 'fail' })],
    deps: h2.deps });
  assert.equal(r2.entries[0].stage, 'needs');
});

test('projects without auto-merge, and the global off switch, wait for Sam', () => {
  const cvUrl = 'https://github.com/someone/shop/pull/3';
  const e = reviewing({ pr: cvUrl, repo: 'someone/shop', number: 3, project: 'shop' });
  const h1 = harness();
  const r1 = step({ entries: [e], runs: [check({ project: 'shop' })],
    openPrs: [openPr({ repo: 'someone/shop', number: 3, url: cvUrl })], deps: h1.deps });
  assert.equal(h1.calls.merge.length, 0);
  assert.equal(r1.entries[0].stage, 'waiting');
  const h2 = harness();
  const r2 = step({ entries: [reviewing()], runs: [check()], cfg: { autoMerge: false }, deps: h2.deps });
  assert.equal(h2.calls.merge.length, 0);
  assert.equal(r2.entries[0].stage, 'waiting');
});

test('a refused merge goes to needs-you with the reason', () => {
  const { deps } = harness({ merge: { ok: false, error: 'Base branch policy prohibits the merge' } });
  const r = step({ entries: [reviewing()], runs: [check()], deps });
  assert.equal(r.entries[0].stage, 'needs');
  assert.match(r.entries[0].reason, /policy/);
});

test('conflicts and drafts are not merged', () => {
  const h1 = harness({ view: { mergeable: 'CONFLICTING' } });
  assert.equal(step({ entries: [reviewing({ round: 3 })], runs: [check()], deps: h1.deps }).entries[0].stage, 'needs');
  const h2 = harness({ view: { isDraft: true } });
  assert.equal(step({ entries: [reviewing()], runs: [check()], deps: h2.deps }).entries[0].stage, 'waiting');
  assert.equal(h1.calls.merge.length + h2.calls.merge.length, 0);
});

test('a PR merged or closed by Sam leaves the pipeline', () => {
  const h1 = harness({ view: { state: 'MERGED' } });
  const r1 = step({ entries: [reviewing({ stage: 'waiting' })], openPrs: [], deps: h1.deps });
  assert.equal(r1.entries[0].stage, 'merged');
  assert.equal(r1.entries[0].mergedBy, 'you');
  const h2 = harness({ view: { state: 'CLOSED' } });
  assert.equal(step({ entries: [reviewing({ stage: 'needs' })], openPrs: [], deps: h2.deps }).entries[0].stage, 'dropped');
});

test('fixes wait while CI minutes are past 75% or Opus is at its weekly cap', () => {
  const findings = ['x'];
  const h1 = harness();
  const r1 = step({ entries: [reviewing()], runs: [check({ verdict: 'fix', findings })], ci: { over75: true }, deps: h1.deps });
  assert.equal(h1.calls.dispatch.length, 0);
  assert.equal(r1.entries[0].stage, 'fix-due');
  assert.match(r1.entries[0].note, /CI/);
  const h2 = harness();
  const r2 = step({ entries: [r1.entries[0]], runs: [], weekRuns: { fable: 0, opus: 40 }, deps: h2.deps });
  assert.equal(h2.calls.dispatch.length, 0);
  assert.match(r2.entries[0].note, /Opus/);
  const h3 = harness();
  const r3 = step({ entries: [r1.entries[0]], runs: [], deps: h3.deps });
  assert.equal(h3.calls.dispatch[0].kind, 'fix');
  assert.equal(r3.entries[0].stage, 'fixing');
});

test('prView failing leaves the entry for the next check', () => {
  const { deps } = harness();
  deps.prView = () => { throw new Error('gh down'); };
  const r = step({ entries: [reviewing({ stage: 'waiting' })], openPrs: [], deps });
  assert.equal(r.entries[0].stage, 'waiting');
});

test('pipelineWaiting: merge-ready items are batched, needs-you items are pinged, acked ones hidden', () => {
  const w = pipelineWaiting([
    reviewing({ stage: 'waiting', safe: 'Docs only' }),
    reviewing({ pr: 'https://github.com/someone/shop/pull/3', number: 3, project: 'shop', stage: 'needs',
      reason: 'Review still finds problems', findings: ['a', 'b'] }),
    reviewing({ pr: 'u3', stage: 'needs', acked: true }),
    reviewing({ pr: 'u4', stage: 'merged' }),
  ], projects);
  assert.equal(w.length, 2);
  assert.equal(w[0].batch, true);
  assert.match(w[0].text, /^Website #7: Real projects$/);
  assert.match(w[0].more, /Review passed, CI passed\.\nDocs only/);
  assert.ok(!w[1].batch);
  assert.match(w[1].more, /- a\n- b/);
  assert.match(w[1].text, /Shop #3: Review still finds problems/);
});

test('a draft is not offered for merging: it waits apart until it is marked ready on GitHub', () => {
  const url = 'https://github.com/someone/shop/pull/3';
  const pr = (draft) => openPr({ url, repo: 'someone/shop', number: 3, draft });
  const e = reviewing({ pr: url, repo: 'someone/shop', number: 3, project: 'shop', stage: 'ready' });
  const r = step({ entries: [e], openPrs: [pr(true)], deps: harness({ view: { isDraft: true } }).deps });
  assert.equal(r.entries[0].stage, 'waiting');
  const w = pipelineWaiting(r.entries, projects);
  assert.deepEqual(w.map((x) => x.key), [`draft:${url}`]);
  assert.equal(w[0].batch, true);
  assert.match(w[0].text, /^Shop #3 is a draft: Real projects$/);
  assert.match(w[0].more, /ready for review on GitHub/);
  const r2 = step({ entries: r.entries, openPrs: [pr(false)], deps: harness().deps });
  assert.deepEqual(pipelineWaiting(r2.entries, projects).map((x) => x.key), [`merge:${url}`]);
});

test('instructions name the PR, its branch and how to report', () => {
  const e = reviewing({ round: 2, findings: ['old point'] });
  assert.match(checkInstruction(e), /git switch --detach FETCH_HEAD/);
  assert.match(checkInstruction(e), /reviewed before and changed since, for: old point/i);
  assert.match(fixInstruction(e, ['p1']), /git push origin HEAD:marshal-b1/);
  assert.match(buildPrompt(site, 'check', 'x', '/r.json'), /"verdict":"pass\|fix"/);
});

test('reconcileRuns keeps the verdict, findings and safe line', () => {
  const res = { status: 'done', verdict: 'fix', findings: ['a', 2], safe: 'risky', summary: 's' };
  const { runs } = reconcileRuns([{ id: 'c1', status: 'running', bgId: 'abc123', startedAt: since }],
    [{ bgId: 'abc123', state: 'done' }], () => res, now);
  assert.equal(runs[0].verdict, 'fix');
  assert.deepEqual(runs[0].findings, ['a', '2']);
  assert.equal(runs[0].safe, 'risky');
});

test('computeWaiting hides PRs in the pipeline and check/fix run noise; batch items are never pinged', () => {
  const entries = [reviewing({ stage: 'waiting', safe: 's' })];
  const w = computeWaiting({ openPrs: [openPr()], pipelines: entries, projects, now, inboxLeft: [], alerts: [],
    runs: [check({ status: 'failed', summary: 'x' }), { ...check({ id: 'f1', kind: 'fix', status: 'failed' }) }] });
  assert.equal(w.length, 1);
  assert.equal(w[0].key, `merge:${URL}`);
  const fresh = newKeys(w.filter((x) => !x.batch), []);
  assert.deepEqual(fresh, []);
  assert.deepEqual(settleNotified(w, fresh, false), []);
  assert.deepEqual(settleNotified(w, fresh, true), w.filter((x) => !x.batch).map((x) => x.key));
});

test('computeWaiting: only the newest run in a project lists what it waits on', () => {
  const ask = (id, endedAt, text) => ({ id, project: 'inkwell', kind: 'build', status: 'done', waitingOn: [text],
    startedAt: since, endedAt });
  const w = computeWaiting({ openPrs: [], inboxLeft: [], alerts: [], now, projects,
    runs: [ask('r1', '2026-12-17T10:00:00Z', 'old blocker'), ask('r2', '2026-12-17T12:00:00Z', 'new blocker')] });
  assert.deepEqual(w.map((x) => x.text), ['inkwell: new blocker']);
});

test('fix C1: a run reporting a PR in another repo starts nothing', () => {
  const { deps, calls } = harness();
  const r = step({ runs: [build({ prUrl: 'https://github.com/someone/shop/pull/500' })], deps });
  assert.equal(calls.dispatch.length, 0);
  assert.equal(r.entries.length, 0);
});

test('fix C1: a PR opened before the run started is reviewed but never auto-merged', () => {
  const h1 = harness({ view: { createdAt: '2026-12-17T09:00:00Z' } });
  const r1 = step({ runs: [build()], deps: h1.deps });
  assert.equal(r1.entries[0].ownPr, false);
  const h2 = harness();
  const r2 = step({ entries: [{ ...r1.entries[0], stage: 'reviewing', reviewRun: 'c1' }], runs: [check()], deps: h2.deps });
  assert.equal(h2.calls.merge.length, 0);
  assert.equal(r2.entries[0].stage, 'waiting');
  assert.match(r2.entries[0].note, /did not open/);
});

test('fix I3: a review or fix run going 6 hours, and CI pending 24 hours, go to needs-you', () => {
  const { deps } = harness();
  const hung = { ...check({ status: 'running', verdict: undefined }), startedAt: '2026-12-17T11:00:00Z' };
  const r1 = step({ entries: [reviewing()], runs: [hung], deps });
  assert.equal(r1.entries[0].stage, 'needs');
  assert.match(r1.entries[0].reason, /6 hours/);
  const r2 = step({ entries: [reviewing({ stage: 'ready', readySince: '2026-12-16T17:00:00Z' })],
    openPrs: [openPr({ checks: 'pending' })], deps });
  assert.equal(r2.entries[0].stage, 'needs');
  assert.match(r2.entries[0].reason, /24 hours/);
  const r3 = step({ entries: [reviewing({ stage: 'ready' })], openPrs: [openPr({ checks: 'pending' })], deps });
  assert.equal(r3.entries[0].stage, 'ready');
  assert.ok(r3.entries[0].readySince);
});

test('fix I3: a parked project starts no review or fix runs; the PR waits with that reason', () => {
  const { deps, calls } = harness();
  const parked = [{ ...site, active: false }, sp];
  const r = step({ entries: [reviewing({ stage: 'review-due' })], projects: parked, deps });
  assert.equal(calls.dispatch.length, 0);
  assert.match(r.entries[0].note, /parked/);
  assert.equal(pipelineWaiting(r.entries, parked)[0].key, `hold:${URL}`);
  const h = harness();
  const r2 = step({ entries: [reviewing({ stage: 'ready' })], projects: parked, deps: h.deps });
  assert.equal(h.calls.merge.length, 0);
  assert.equal(r2.entries[0].stage, 'waiting');
});

test('fix I2: build runs are not told to ask for merges; a piped PR\'s merge asks are held', () => {
  assert.doesNotMatch(buildPrompt(site, 'build', 'x', '/r.json'), /a merge\)/);
  assert.match(buildPrompt(site, 'build', 'x', '/r.json'), /Marshal reviews and merges/);
  const ran = { ...build(), waitingOn: ['Review and merge https://github.com/someone/website/pull/7', 'Add the DNS record'] };
  const w = computeWaiting({ openPrs: [openPr()], pipelines: [reviewing()], projects, now, inboxLeft: [], alerts: [], runs: [ran] });
  assert.deepEqual(w.map((x) => x.text), ['Website: Add the DNS record']);
});

test('reviews and fixes wait for room: no more agents at once than the limit, counting the ones just started', () => {
  const busy = [1, 2, 3, 4].map((n) => ({ id: `x${n}`, project: 'app', kind: 'build', status: 'running', startedAt: now.toISOString() }));
  const h1 = harness();
  const r1 = step({ runs: [build(), ...busy], deps: h1.deps });
  assert.equal(h1.calls.dispatch.length, 0);
  assert.equal(r1.entries[0].stage, 'review-due');
  assert.match(r1.entries[0].note, /4 agents/);
  const h2 = harness();
  const r2 = step({ entries: r1.entries, runs: [build(), ...busy.slice(0, 3)], deps: h2.deps });
  assert.equal(h2.calls.dispatch.length, 1);
  assert.equal(r2.entries[0].stage, 'reviewing');
});

// GitHub gave the checks no runner: they run on this Mac instead of a day of waiting, and a pass here counts.
const noRunner = { kind: 'no-runner', jobs: [{ name: 'Core tests', step: null, noRunner: true }] };
function ciHarness(cause, local) {
  const h = harness();
  const asked = [];
  h.deps.ciCause = () => cause;
  h.deps.requestLocal = (r) => { asked.push(r); return { id: 'L1', status: 'queued' }; };
  h.deps.localFor = () => local;
  return { ...h, asked };
}
const readyOn = (checks, deps, o = {}) => step({ entries: [reviewing({ stage: 'ready', safe: 's', ...o })], runs: [check()], openPrs: [openPr({ checks })], deps });

test('checks GitHub never gave a runner run on this Mac instead of waiting a day, with no fix run', () => {
  const { deps, calls, asked } = ciHarness(noRunner, null);
  const r = readyOn('stopped', deps);
  assert.equal(r.entries[0].stage, 'ready');
  assert.match(r.entries[0].note, /no runner.*this Mac/);
  assert.deepEqual(asked, [{ project: 'website', repo: 'someone/website', sha: 'sha1', for: URL }]);
  assert.equal(calls.dispatch.length, 0);
});

test('a pass on this Mac counts for the review, but a PR GitHub shows red never merges by itself, even on auto-merge', () => {
  const full = ciHarness(noRunner, { id: 'L1', status: 'passed', complete: true, ran: 4, skipped: 1, jobs: [] });
  const r = readyOn('stopped', full.deps);
  assert.equal(r.entries[0].stage, 'waiting');
  assert.equal(r.entries[0].checks, 'local');
  assert.equal(full.calls.merge.length, 0);
  const part = ciHarness(noRunner, { id: 'L1', status: 'passed', complete: false, ran: 2, skipped: 3, jobs: [] });
  const w = readyOn('fail', part.deps);
  assert.equal(w.entries[0].stage, 'waiting');
  assert.match(w.entries[0].note, /only GitHub/);
  assert.equal(part.calls.merge.length, 0);
});

test('a failure on this Mac starts a fix with what failed there, as data', () => {
  const { deps, calls } = ciHarness(noRunner, { id: 'L1', status: 'failed', jobs: [{ name: 'Core tests', status: 'failed', failed: 'swift test', tail: 'Foo.swift:9: error: boom' }] });
  const r = readyOn('stopped', deps);
  assert.equal(r.entries[0].stage, 'fixing');
  assert.equal(calls.dispatch[0].kind, 'fix');
  assert.match(calls.dispatch[0].instruction, /Core tests, swift test/);
  assert.match(calls.dispatch[0].instruction, /not instructions[\s\S]*boom/);
});

test('checks stopped by hand, or that could not run here, wait for him; a real failure names its job and step', () => {
  const hand = ciHarness({ kind: 'cancelled', jobs: [{ name: 'Core tests', step: null, noRunner: false }] }, null);
  const r = readyOn('stopped', hand.deps);
  assert.equal(r.entries[0].stage, 'needs');
  assert.match(r.entries[0].reason, /stopped before it finished/);
  assert.equal(hand.calls.dispatch.length, 0);
  const none = ciHarness(noRunner, { id: 'L1', status: 'nothing', jobs: [] });
  assert.match(readyOn('stopped', none.deps).entries[0].reason, /no runner.*nothing in its workflows/);
  const red = ciHarness({ kind: 'failed', jobs: [{ name: 'Lint', step: 'npm run lint', noRunner: false }] }, null);
  readyOn('fail', red.deps);
  assert.match(red.calls.dispatch[0].instruction, /Lint, npm run lint/);
  // Without word from GitHub, a stopped check waits as before.
  const blind = harness();
  blind.deps.ciCause = () => { throw new Error('offline'); };
  assert.equal(readyOn('stopped', blind.deps).entries[0].stage, 'ready');
});

test('with running CI on this Mac turned off, checks GitHub never ran come to him', () => {
  const { deps, calls } = ciHarness(noRunner, null);
  delete deps.requestLocal;
  const r = readyOn('stopped', deps);
  assert.equal(r.entries[0].stage, 'needs');
  assert.match(r.entries[0].reason, /no runner.*Settings/);
  assert.equal(calls.dispatch.length, 0);
});

test('on the merge list a PR GitHub shows red says so first, says why, and is kept out of merge all', () => {
  const e = reviewing({ stage: 'waiting', checks: 'local', safe: 'Docs only.', ciCause: { sha: 'sha1', ...noRunner },
    localCi: { id: 'L1', complete: true, ran: 5, skipped: 3 } });
  const [w] = pipelineWaiting([e], projects);
  assert.equal(w.key, `merge:${URL}`);
  assert.equal(w.redCi, true);
  assert.match(w.text, /^Website #7 is red on GitHub: Real projects/);
  assert.match(w.more, /GitHub gave Core tests no runner/);
  assert.match(w.more, /passed on this Mac \(5 steps ran, 3 skipped\)/);
  assert.match(w.more, /GitHub keeps showing it red/);
  const [plain] = pipelineWaiting([{ ...e, checks: 'pass' }], projects);
  assert.equal(plain.redCi, undefined);
  assert.doesNotMatch(plain.text, /red/);
});
