import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const here = dirname(fileURLToPath(import.meta.url));
const { parseCi } = await import('../lib/ci.mjs');
const { mapPr, checkState } = await import('../lib/github.mjs');
const { weeklyUsage, family } = await import('../lib/usage.mjs');
const { parseAgents } = await import('../lib/agents.mjs');

test('parseCi reads projected minutes and dollars from the script output', () => {
  const out = 'Last 7 days: 146 minutes. At that pace the month ends near 682 minutes, $0.00.\nFailed: 49';
  assert.deepEqual(parseCi(out, 1500), { projected: 682, dollars: 0, over75: false });
  assert.equal(parseCi('At that pace the month ends near 1,600 minutes, $0.00.', 1500).over75, true);
  assert.equal(parseCi('At that pace the month ends near 900 minutes, $3.50.', 1500).over75, true);
  assert.equal(parseCi('garbage', 1500), null);
});

test('checkState folds the rollup into pass, fail, pending or none', () => {
  assert.equal(checkState([]), 'none');
  assert.equal(checkState([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }]), 'pass');
  assert.equal(checkState([{ status: 'IN_PROGRESS', conclusion: '' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'pending');
  // A cancelled check that also ran to the end under the same name was superseded: it passed.
  assert.equal(checkState([{ name: 'test', status: 'COMPLETED', conclusion: 'CANCELLED' }, { name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'pass');
  // One that never finished is stopped: nothing failed, so nobody is sent to fix it, and Marshal finds out why.
  assert.equal(checkState([{ name: 'core', status: 'COMPLETED', conclusion: 'CANCELLED' }, { name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'stopped');
  assert.equal(checkState([{ name: 'core', status: 'COMPLETED', conclusion: 'CANCELLED' }, { name: 'build', status: 'IN_PROGRESS' }]), 'pending');
  assert.equal(checkState([{ status: 'COMPLETED', conclusion: 'CANCELLED' }, { status: 'COMPLETED', conclusion: 'FAILURE' }]), 'fail');
  assert.equal(checkState([{ status: 'COMPLETED', conclusion: 'FAILURE' }, { status: 'IN_PROGRESS' }]), 'fail');
  assert.equal(checkState([{ status: 'COMPLETED', conclusion: 'SKIPPED' }]), 'pass');
});

test('mapPr keeps the full URL and repo', () => {
  const pr = mapPr('someone/shop', { number: 7, title: 'T', url: 'https://github.com/someone/shop/pull/7',
    isDraft: false, headRefName: 'b', statusCheckRollup: [] });
  assert.deepEqual(pr, { repo: 'someone/shop', number: 7, title: 'T',
    url: 'https://github.com/someone/shop/pull/7', draft: false, branch: 'b', checks: 'none', head: null, mergedAt: null, sha: null, createdAt: null });
});

test('family maps model ids to fable, opus, sonnet or haiku', () => {
  assert.equal(family('claude-opus-5-5'), 'opus');
  assert.equal(family('claude-fable-5-2'), 'fable');
  assert.equal(family('claude-haiku-5-5'), 'haiku');
  assert.equal(family('<synthetic>'), 'other');
});

test('weeklyUsage sums tokens per family since a date, counting each message once, and resumes from offsets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'marshal-usage-'));
  mkdirSync(join(dir, 'proj'));
  const f = join(dir, 'proj', 's.jsonl');
  copyFileSync(join(here, 'fixtures', 'usage.jsonl'), f);
  const since = new Date('2026-12-09T00:00:00Z');
  const cache = join(dir, 'cache.json');
  const u = weeklyUsage(since, { dir, cacheFile: cache });
  assert.deepEqual(u.opus, { input: 150, output: 20 });
  assert.deepEqual(u.fable, { input: 10, output: 5 });
  assert.equal(u.haiku, undefined);
  appendFileSync(f, '{"type":"assistant","timestamp":"2026-12-16T10:00:00Z","message":{"id":"m9","model":"claude-opus-5-5","usage":{"input_tokens":1,"output_tokens":1}}}\n');
  assert.deepEqual(weeklyUsage(since, { dir, cacheFile: cache }).opus, { input: 151, output: 21 });
});

test('parseAgents keeps id, session, cwd, status and state', () => {
  const json = JSON.stringify([{ pid: 1, id: '5a2fd776', cwd: '/x', kind: 'background', sessionId: 's',
    name: 'marshal probe', status: 'idle', state: 'done' }, { pid: 2, cwd: '/y', kind: 'interactive', sessionId: 't',
    name: 'me', status: 'busy' }]);
  assert.deepEqual(parseAgents(json), [
    { bgId: '5a2fd776', sessionId: 's', cwd: '/x', name: 'marshal probe', status: 'idle', state: 'done', background: true },
    { bgId: null, sessionId: 't', cwd: '/y', name: 'me', status: 'busy', state: null, background: false },
  ]);
  assert.deepEqual(parseAgents('not json'), null);
});

test('github: open PRs carry their head commit; the merge method prefers a merge commit', async () => {
  const { mapPr, mergeMethod } = await import('../lib/github.mjs');
  assert.equal(mapPr('o/r', { number: 1, title: 't', url: 'u', headRefOid: 'abc' }).head, 'abc');
  assert.equal(mergeMethod({ mergeCommitAllowed: true, squashMergeAllowed: true }), 'merge');
  assert.equal(mergeMethod({ mergeCommitAllowed: false, squashMergeAllowed: true }), 'squash');
  assert.equal(mergeMethod({ rebaseMergeAllowed: true }), 'rebase');
  assert.equal(mergeMethod({}), null);
});

test('a merged PR carries its merge commit, so its CI can be watched', () => {
  assert.equal(mapPr('o/r', { number: 1, mergeCommit: { oid: 'abc123' }, mergedAt: '2026-12-16T05:10:00Z' }).sha, 'abc123');
  assert.equal(mapPr('o/r', { number: 2 }).sha, null);
});
