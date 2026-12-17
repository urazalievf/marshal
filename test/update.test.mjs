import { test } from 'node:test';
import assert from 'node:assert/strict';

const { updateDecision, mainRoot } = await import('../lib/update.mjs');

test('on main: pull only when clean and behind', () => {
  assert.equal(updateDecision({ branch: 'main', clean: true, behind: 2 }), 'pull');
  assert.equal(updateDecision({ branch: 'main', clean: false, behind: 2 }), 'none');
  assert.equal(updateDecision({ branch: 'main', clean: true, behind: 0 }), 'none');
});

test('on a branch: hand over to main once the branch is merged, never otherwise', () => {
  assert.equal(updateDecision({ branch: 'marshal-v0.2.0-console', clean: true, merged: true }), 'handoff');
  assert.equal(updateDecision({ branch: 'marshal-v0.2.0-console', clean: true, merged: false }), 'none');
  assert.equal(updateDecision({ branch: 'marshal-v0.2.0-console', clean: false, merged: true }), 'none');
});

test('run reports always live in the main checkout, even when Marshal runs from a worktree', () => {
  assert.equal(mainRoot('/Users/f/Projects/marshal/.claude/worktrees/console'), '/Users/f/Projects/marshal');
  assert.equal(mainRoot('/Users/f/Projects/marshal'), '/Users/f/Projects/marshal');
});

// ---------- with real git repos ----------

import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Never the real data folder.
process.env.MARSHAL_HOME = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'marshal-iso-'));

const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t' };
const g = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
function repos() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'marshal-test-')));
  g(base, 'init', '-q', '--bare', '-b', 'main', 'o.git');
  g(base, 'clone', '-q', join(base, 'o.git'), 'marshal');
  const main = join(base, 'marshal');
  mkdirSync(join(main, 'bin'));
  writeFileSync(join(main, 'bin', 'marshal.mjs'), '// v1\n');
  g(main, 'add', '.');
  g(main, 'commit', '-q', '-m', 'v1');
  g(main, 'push', '-q', 'origin', 'main');
  return { base, main };
}
const mergeOnOrigin = (base, branch) => {
  g(base, 'clone', '-q', join(base, 'o.git'), 'other');
  const other = join(base, 'other');
  if (branch) g(other, 'merge', '-q', '--no-ff', `origin/${branch}`, '-m', 'merge');
  else {
    writeFileSync(join(other, 'bin', 'marshal.mjs'), '// v2\n');
    g(other, 'commit', '-q', '-am', 'v2');
  }
  g(other, 'push', '-q', 'origin', 'main');
};

test('on main: a clean checkout behind origin fast-forwards and restarts the console', async () => {
  const { selfUpdate } = await import('../lib/update.mjs');
  const { base, main } = repos();
  mergeOnOrigin(base, null);
  let restarted = 0;
  assert.equal(selfUpdate(main, { restart: () => { restarted += 1; } }), 'pull');
  assert.equal(g(main, 'rev-parse', 'HEAD'), g(main, 'rev-parse', 'origin/main'));
  assert.equal(restarted, 1);
});

test('from a merged worktree: main fast-forwards and the marshal link points back at main, nothing reinstalled', async () => {
  const { selfUpdate } = await import('../lib/update.mjs');
  const { base, main } = repos();
  const wt = join(main, '.claude', 'worktrees', 'console');
  g(main, 'worktree', 'add', '-q', '-b', 'feat', wt);
  writeFileSync(join(wt, 'bin', 'marshal.mjs'), '// feat\n');
  g(wt, 'commit', '-q', '-am', 'feat');
  g(wt, 'push', '-q', 'origin', 'feat');
  const link = join(base, 'marshal-link');
  symlinkSync(join(wt, 'bin', 'marshal.mjs'), link);
  assert.equal(selfUpdate(wt, { link, restart: () => {} }), 'none');
  mergeOnOrigin(base, 'feat');
  let restarted = 0;
  assert.equal(selfUpdate(wt, { link, restart: () => { restarted += 1; } }), 'handoff');
  assert.equal(readlinkSync(link), join(main, 'bin', 'marshal.mjs'));
  assert.equal(g(main, 'rev-parse', 'HEAD'), g(main, 'rev-parse', 'origin/main'));
  assert.equal(restarted, 1);
});

test('from a merged worktree: a dirty main checkout is left alone', async () => {
  const { selfUpdate } = await import('../lib/update.mjs');
  const { base, main } = repos();
  const wt = join(main, '.claude', 'worktrees', 'console');
  g(main, 'worktree', 'add', '-q', '-b', 'feat', wt);
  writeFileSync(join(wt, 'bin', 'marshal.mjs'), '// feat\n');
  g(wt, 'commit', '-q', '-am', 'feat');
  g(wt, 'push', '-q', 'origin', 'feat');
  mergeOnOrigin(base, 'feat');
  writeFileSync(join(main, 'bin', 'marshal.mjs'), '// local edit\n');
  const link = join(base, 'marshal-link');
  symlinkSync(join(wt, 'bin', 'marshal.mjs'), link);
  assert.equal(selfUpdate(wt, { link, restart: () => {} }), 'none');
  assert.equal(readlinkSync(link), join(wt, 'bin', 'marshal.mjs'));
});
