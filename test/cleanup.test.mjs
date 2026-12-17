import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-cleanup-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-cleanupv-'));
const C = await import('../lib/cleanup.mjs');

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
const commit = (cwd, file, text) => { writeFileSync(join(cwd, file), text); git(cwd, 'add', file); git(cwd, ...ID, 'commit', '-qm', file); return git(cwd, 'rev-parse', 'HEAD'); };

// One repo with an origin and one worktree for each case.
function setup() {
  const base = mkdtempSync(join(tmpdir(), 'marshal-wt-'));
  const origin = join(base, 'origin.git');
  const repo = join(base, 'shop');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  commit(repo, 'a.txt', 'a');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  const heads = {};
  const add = (name, branch, { work = true, push = true } = {}) => {
    const wt = join(repo, '.claude', 'worktrees', name);
    git(repo, 'worktree', 'add', '-q', wt, '-b', branch);
    if (work) heads[name] = commit(wt, `${name}.txt`, name);
    if (push) git(wt, 'push', '-q', 'origin', branch);
    return wt;
  };
  add('marshal-r1', 'worktree-marshal-r1');
  add('mine', 'feat/mine');
  writeFileSync(join(add('dirty', 'feat/dirty'), 'dirty.txt'), 'changed');
  writeFileSync(join(add('fresh', 'feat/fresh'), 'new-notes.md'), 'not in git');
  const ahead = add('ahead', 'feat/ahead');
  commit(ahead, 'more.txt', 'more');
  add('marshal-r2', 'worktree-marshal-r2', { work: false, push: false });
  add('marshal-r3', 'worktree-marshal-r3');
  add('nopr', 'feat/nopr');
  add('closed', 'feat/closed');
  const pr = (branch, state, oid, n) => ({ number: n, state, url: `https://github.com/me/shop/pull/${n}`, headRefOid: oid });
  const prs = {
    'worktree-marshal-r1': pr('worktree-marshal-r1', 'MERGED', heads['marshal-r1'], 1), 'feat/mine': pr('feat/mine', 'MERGED', heads.mine, 2),
    'feat/dirty': pr('feat/dirty', 'MERGED', heads.dirty, 3), 'feat/fresh': pr('feat/fresh', 'MERGED', heads.fresh, 4),
    'feat/ahead': pr('feat/ahead', 'MERGED', heads.ahead, 5), 'worktree-marshal-r3': pr('worktree-marshal-r3', 'OPEN', heads['marshal-r3'], 6),
    'feat/closed': pr('feat/closed', 'CLOSED', heads.closed, 7),
  };
  const runs = [{ id: 'r1', project: 'shop', status: 'done', prUrl: prs['worktree-marshal-r1'].url }, { id: 'r2', project: 'shop', status: 'done', nothing: true },
    { id: 'r3', project: 'shop', status: 'running' }];
  const project = { id: 'shop', name: 'Shop', kind: 'code', repo: 'me/shop', path: repo };
  return { base, repo, project, runs, prFor: (_p, branch) => prs[branch] || null };
}

const later = (days) => new Date(Date.now() + days * 86_400_000);
const byName = (list) => Object.fromEntries(list.map((x) => [basename(x.path), x]));

test('finished worktrees: Marshal cleans its own runs, his own merged ones wait for his OK, anything unsaved stays', () => {
  const s = setup();
  const found = byName(C.scanLeftovers({ projects: [s.project], runs: s.runs, now: later(2), prFor: s.prFor }));
  assert.equal(found['marshal-r1'].verdict, 'auto');
  assert.match(found['marshal-r1'].why, /merged/);
  assert.equal(found['marshal-r2'].verdict, 'auto');
  assert.match(found['marshal-r2'].why, /without a pull request/);
  assert.equal(found.mine.verdict, 'ask');
  assert.equal(found.closed.verdict, 'ask');
  assert.match(found.closed.why, /closed/);
  for (const [name, why] of [['dirty', /changes/], ['fresh', /changes/], ['ahead', /not in/], ['marshal-r3', /running|open/], ['nopr', /no pull request/]]) {
    assert.equal(found[name].verdict, 'keep', name);
    assert.match(found[name].why, why, name);
  }
  assert.ok(found.mine.kb > 0 && found.mine.pr === 'https://github.com/me/shop/pull/2' && found.mine.project === 'shop');
});

test('a worktree used in the last day is kept, even when its PR merged', () => {
  const s = setup();
  const found = byName(C.scanLeftovers({ projects: [s.project], runs: s.runs, now: new Date(), prFor: s.prFor }));
  assert.equal(found.mine.verdict, 'keep');
  assert.match(found.mine.why, /last day/);
});

test('moving one to the Trash removes the worktree and its branch, and refuses if it changed since the scan', () => {
  const s = setup();
  const trash = join(s.base, 'Trash');
  mkdirSync(trash);
  const toTrash = (p) => renameSync(p, join(trash, basename(p)));
  const found = byName(C.scanLeftovers({ projects: [s.project], runs: s.runs, now: later(2), prFor: s.prFor }));
  assert.equal(C.removeWorktree(found.mine, { trash: toTrash }), true);
  assert.ok(!existsSync(found.mine.path) && existsSync(join(trash, 'mine')));
  assert.doesNotMatch(git(s.repo, 'worktree', 'list'), /worktrees\/mine/);
  assert.doesNotMatch(git(s.repo, 'branch', '--list', 'feat/mine'), /feat\/mine/);
  writeFileSync(join(found['marshal-r1'].path, 'late.txt'), 'written after the scan');
  assert.equal(C.removeWorktree(found['marshal-r1'], { trash: toTrash }), false);
  assert.ok(existsSync(found['marshal-r1'].path));
  assert.equal(C.removeWorktree({ ...found.dirty, verdict: 'ask' }, { trash: toTrash }), false);
  assert.ok(existsSync(found.dirty.path));
});

test('the main checkout and projects without a folder are never listed', () => {
  const s = setup();
  const found = C.scanLeftovers({ projects: [s.project, { id: 'notes', kind: 'notes' }, { id: 'gone', kind: 'code', path: join(s.base, 'nope') }],
    runs: s.runs, now: later(2), prFor: s.prFor });
  assert.ok(found.every((x) => x.path.includes('/.claude/worktrees/')));
});

test('Today shows one quiet line for his own finished worktrees, with the space they take', () => {
  const left = [{ project: 'shop', path: '/r/.claude/worktrees/a', verdict: 'ask', kb: 1_500_000, why: 'PR merged' },
    { project: 'site', path: '/s/.claude/worktrees/b', verdict: 'ask', kb: 600_000, why: 'PR closed without merging' },
    { project: 'site', path: '/s/.claude/worktrees/c', verdict: 'keep', kb: 0, why: 'has changes' }];
  const [w] = C.tidyWaiting(left);
  assert.equal(w.batch, true);
  assert.match(w.key, /^tidy:/);
  assert.match(w.text, /2 finished worktrees take 2\.1 GB/);
  assert.match(w.more, /shop: a/);
  assert.doesNotMatch(w.more, /: c/);
  assert.deepEqual(C.tidyWaiting(left.slice(2)), []);
  assert.deepEqual(C.tidyWaiting([]), []);
});

test("a Claude session's lock left behind after the session ended does not keep a worktree forever", async () => {
  const { staleClaudeLock, removeRunWorktree } = await import('../lib/git.mjs');
  const mine = execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8' }).trim();
  assert.equal(staleClaudeLock(`claude session marshal-x (pid ${process.pid} start ${mine})`), false);
  assert.equal(staleClaudeLock(`claude session marshal-x (pid ${process.pid} start Wed Dec 16 22:43:34 2026)`), true);
  assert.equal(staleClaudeLock('claude session marshal-x (pid 999999 start Wed Dec 16 22:43:34 2026)'), true);
  assert.equal(staleClaudeLock('kept for the release'), false);
  assert.equal(staleClaudeLock(''), false);

  const s = setup();
  const wt = (name) => join(s.repo, '.claude', 'worktrees', name);
  git(s.repo, 'worktree', 'lock', '--reason', 'claude session marshal-r1 (pid 999999 start Wed Dec 16 22:43:34 2026)', wt('marshal-r1'));
  git(s.repo, 'worktree', 'lock', '--reason', `claude session mine (pid ${process.pid} start ${mine})`, wt('mine'));
  const found = byName(C.scanLeftovers({ projects: [s.project], runs: s.runs, now: later(2), prFor: s.prFor }));
  assert.equal(found['marshal-r1'].verdict, 'auto');
  assert.equal(found.mine.verdict, 'keep');
  assert.match(found.mine.why, /in use/);
  const trash = join(s.base, 'Trash');
  mkdirSync(trash);
  assert.equal(C.removeWorktree(found['marshal-r1'], { trash: (p) => renameSync(p, join(trash, basename(p))) }), true);
  assert.doesNotMatch(git(s.repo, 'worktree', 'list'), /marshal-r1/);

  // The removal right after a merge (tick) gets past a stale lock too, and still not past a live one.
  git(s.repo, 'worktree', 'lock', '--reason', 'claude session marshal-r2 (pid 999999 start Wed Dec 16 22:43:34 2026)', wt('marshal-r2'));
  assert.equal(removeRunWorktree(s.repo, 'r2', { prMerged: false }), 'removed');
  git(s.repo, 'worktree', 'add', '-q', wt('marshal-r4'), '-b', 'worktree-marshal-r4');
  git(s.repo, 'worktree', 'lock', '--reason', `claude session marshal-r4 (pid ${process.pid} start ${mine})`, wt('marshal-r4'));
  assert.equal(removeRunWorktree(s.repo, 'r4', { prMerged: false }), 'locked');
});

test('Move to Trash on Today checks each one again, records the decision, and Keep takes the line off for good', async () => {
  const { makeDeps, liveWaiting } = await import('../lib/server.mjs');
  const { paths } = await import('../lib/paths.mjs');
  const s = setup();
  const found = C.scanLeftovers({ projects: [s.project], runs: s.runs, now: later(2), prFor: s.prFor });
  writeFileSync(paths().leftovers, JSON.stringify(found));
  const [item] = C.tidyWaiting(found);
  writeFileSync(paths().state, JSON.stringify({ waiting: [item, { key: 'life:x', text: 'x' }] }));
  writeFileSync(join(found.find((x) => basename(x.path) === 'closed').path, 'late.md'), 'written after the check');
  const deps = makeDeps({ helper: async () => ({}) });
  assert.deepEqual(deps.cleanup('rm -rf'), { error: 'unknown action' });
  const r = deps.cleanup('trash');
  assert.equal(r.moved, 1);
  assert.equal(r.kept, 1);
  const left = byName(JSON.parse(readFileSync(paths().leftovers, 'utf8')));
  assert.ok(!left.mine && !existsSync(found.find((x) => basename(x.path) === 'mine').path));
  assert.equal(left.closed.verdict, 'keep');
  assert.match(left.closed.why, /changed since/);
  assert.ok(left['marshal-r1'] && existsSync(left['marshal-r1'].path), "runs' worktrees are the daily check's, not this button's");
  assert.deepEqual(JSON.parse(readFileSync(paths().state, 'utf8')).waiting.map((w) => w.key), ['life:x']);
  assert.match(readFileSync(join(process.env.MARSHAL_VAULT, 'Projects', 'Marshal', 'decisions.md'), 'utf8'), /Finished worktrees: 2.*moved 1 to the Trash/);

  const again = C.scanLeftovers({ projects: [s.project], runs: s.runs, now: later(2), prFor: s.prFor })
    .map((x) => (basename(x.path) === 'closed' ? { ...x, verdict: 'ask' } : x));
  writeFileSync(paths().leftovers, JSON.stringify(again));
  assert.equal(deps.cleanup('keep').moved, 0);
  assert.ok(JSON.parse(readFileSync(paths().leftovers, 'utf8')).filter((x) => x.verdict === 'ask').every((x) => x.dismissed));
  assert.deepEqual(liveWaiting([item, { key: 'life:x' }], { tidy: [] }).map((w) => w.key), ['life:x']);
  assert.deepEqual(liveWaiting([item], { tidy: [item.key] }).map((w) => w.key), [item.key]);
  assert.deepEqual(liveWaiting([item], {}).map((w) => w.key), [item.key]);
});
