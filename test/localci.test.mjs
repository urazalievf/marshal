import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-localci-'));
const L = await import('../lib/localci.mjs');

const CI = `name: CI
on:
  push:
  workflow_dispatch:
env:
  APP: kit
jobs:
  core:
    name: Core tests
    runs-on: macos-15
    steps:
      - uses: actions/checkout@v4
      - name: Test
        run: swift test
      - name: Only on GitHub
        if: steps.gates.outputs.build == 'true'
        run: echo gated
      - name: On a Mac
        if: runner.os == 'macOS'
        run: echo mac
  builds:
    name: Build \${{ matrix.scheme }}
    runs-on: macos-15
    strategy:
      matrix:
        include:
          - scheme: KitMac
            destination: generic/platform=macOS
          - scheme: KitiOS
            destination: generic/platform=iOS Simulator
    defaults:
      run:
        working-directory: Apps
    steps:
      - name: Build
        run: xcodebuild -scheme "\${{ matrix.scheme }}" -destination "\${{ matrix.destination }}" APP=\${{ env.APP }}
`;
const DEPLOY = `name: Deploy
on:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: npm ci
      - run: sudo apt-get install -y jq
      - run: npx wrangler deploy
      - run: echo \${{ secrets.TOKEN }}
      - name: Notify
        env:
          KEY: \${{ secrets.KEY }}
        run: ./notify.sh
      - run: git push origin HEAD:release
      - run: swift build -c release
  ship:
    runs-on: ubuntu-latest
    environment: production
    steps:
      - run: npm test
  publish-docs:
    runs-on: ubuntu-latest
    steps:
      - run: npm run docs
`;
const MANUAL = `on: workflow_dispatch
jobs:
  x:
    runs-on: ubuntu-latest
    steps:
      - run: echo manual
`;

const repoWith = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'marshal-wf-'));
  mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, '.github', 'workflows', f), text);
  return dir;
};

test('local CI: push and pull request workflows only, each matrix row its own job, values filled in', () => {
  const jobs = L.planFor(repoWith({ 'ci.yml': CI, 'manual.yml': MANUAL }));
  assert.deepEqual(jobs.map((j) => j.name), ['Core tests', 'Build KitMac', 'Build KitiOS']);
  const mac = jobs[1].steps[0];
  assert.equal(mac.run, 'xcodebuild -scheme "KitMac" -destination "generic/platform=macOS" APP=kit');
  assert.equal(mac.cwd, 'Apps');
  assert.equal(mac.skip, null);
  const core = jobs[0].steps;
  assert.deepEqual(core.map((s) => s.skip), ['a GitHub action', null, 'only runs on GitHub', null]);
});

test('local CI: nothing that deploys, publishes, pushes, installs or needs a secret runs on this Mac', () => {
  const jobs = L.planFor(repoWith({ 'deploy.yml': DEPLOY }));
  const [t, ship, docs] = jobs;
  assert.deepEqual(t.steps.map((s) => s.skip), [null, 'installs on this Mac', 'deploys or publishes', 'needs a secret', 'needs a secret',
    'pushes', null]);
  assert.equal(ship.skip, 'a deployment');
  assert.equal(docs.skip, 'deploys or publishes');
});

test('local CI: a project\'s own check command replaces its workflows', () => {
  const jobs = L.planFor(repoWith({ 'ci.yml': CI }), { check: 'npm test' });
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].steps.map((s) => [s.run, s.skip]), [['npm test', null]]);
});

test('local CI: a job stops at its first failing step, the other jobs still run, and each keeps its log\'s last lines', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marshal-run-'));
  const jobs = [
    { name: 'A', skip: null, steps: [{ name: 'one', run: 'echo one', skip: null }, { name: 'two', run: 'echo broke >&2; exit 3', skip: null }, { name: 'three', run: 'echo never', skip: null }] },
    { name: 'B', skip: null, steps: [{ name: 'checkout', skip: 'a GitHub action' }, { name: 'ok', run: 'echo "$CI-$GITHUB_TOKEN"', skip: null }] },
  ];
  const r = await L.runPlan(jobs, { cwd: dir, logDir: join(dir, 'logs'), env: { GITHUB_TOKEN: 'secret', PATH: process.env.PATH } });
  assert.equal(r.status, 'failed');
  assert.deepEqual(r.jobs.map((j) => j.status), ['failed', 'passed']);
  assert.deepEqual(r.jobs[0].steps.map((s) => s.status), ['passed', 'failed', 'not run']);
  assert.equal(r.jobs[0].failed, 'two');
  assert.match(r.jobs[0].tail, /broke/);
  assert.match(readFileSync(r.jobs[1].steps[1].log, 'utf8'), /^true-$/m, 'CI is set and tokens are not passed on');
  assert.equal(r.complete, true);
});

test('local CI: a step that runs too long is stopped and fails; nothing to run is not a pass', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marshal-run-'));
  const slow = await L.runPlan([{ name: 'A', skip: null, steps: [{ name: 'slow', run: 'sleep 5', skip: null }] }], { cwd: dir, logDir: join(dir, 'l'), stepMs: 300 });
  assert.equal(slow.status, 'failed');
  assert.match(slow.jobs[0].tail, /stopped after/);
  const none = await L.runPlan([{ name: 'A', skip: null, steps: [{ name: 'checkout', skip: 'a GitHub action' }] }], { cwd: dir, logDir: join(dir, 'l') });
  assert.equal(none.status, 'nothing');
  const gated = await L.runPlan([{ name: 'A', skip: null, steps: [{ name: 't', run: 'true', skip: null }, { name: 'g', skip: 'only runs on GitHub' }] }], { cwd: dir, logDir: join(dir, 'l') });
  assert.equal(gated.status, 'passed');
  assert.equal(gated.complete, false);
});

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test('local CI: runs a commit from the project\'s own branches in a worktree of its own, then removes it', async () => {
  const origin = mkdtempSync(join(tmpdir(), 'marshal-origin-'));
  git(origin, 'init', '-q', '-b', 'main');
  git(origin, 'config', 'user.email', 't@example.com');
  git(origin, 'config', 'user.name', 't');
  mkdirSync(join(origin, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(origin, '.github', 'workflows', 'ci.yml'), 'on: push\njobs:\n  t:\n    runs-on: macos-15\n    steps:\n      - run: test -f marker && echo found\n');
  writeFileSync(join(origin, 'marker'), 'x');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'one');
  const sha = git(origin, 'rev-parse', 'HEAD');
  const repo = join(mkdtempSync(join(tmpdir(), 'marshal-clone-')), 'r');
  git(tmpdir(), 'clone', '-q', origin, repo);
  const r = await L.runLocal({ project: { id: 'kit', path: repo }, sha, id: 'abc123' });
  assert.equal(r.status, 'passed', JSON.stringify(r));
  assert.equal(r.sha, sha);
  assert.equal(existsSync(join(repo, '.claude', 'worktrees', 'ci-abc123')), false);
  assert.equal(git(repo, 'worktree', 'list').split('\n').length, 1);
  assert.equal((await L.runLocal({ project: { id: 'kit', path: repo }, sha: '0'.repeat(40), id: "abc124" })).status, "error");
  // A commit no branch on GitHub holds (here: never pushed; in life: someone's fork) does not run on this Mac.
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'local only');
  const unpushed = await L.runLocal({ project: { id: 'kit', path: repo }, sha: git(repo, 'rev-parse', 'HEAD'), id: 'abc125' });
  assert.equal(unpushed.status, 'error');
  assert.match(unpushed.note, /own branches/);
});

test('local CI: one request per commit, and one run at a time', () => {
  const now = new Date('2026-12-17T20:00:00Z');
  const a = L.requestLocal({ project: 'kit', repo: 'o/kit', sha: 'a1', for: 'ci:o/kit#1' }, now);
  assert.equal(L.requestLocal({ project: 'kit', repo: 'o/kit', sha: 'a1', for: 'https://github.com/o/kit/pull/2' }, now).id, a.id);
  L.requestLocal({ project: 'kit', repo: 'o/kit', sha: 'b2', for: 'x' }, now);
  const started = [];
  const spawn = (cmd, args) => { started.push(args.at(-1)); return { pid: 999999, unref() {} }; };
  assert.equal(L.startNext({ spawn, now }), a.id);
  assert.equal(L.localFor('kit', 'a1').status, 'running');
  assert.equal(L.startNext({ spawn, now, alive: () => true }), null);
  assert.equal(L.startNext({ spawn, now, alive: () => false }), L.localFor('kit', 'b2').id);
  assert.equal(L.localFor('kit', 'a1').status, 'error');
  assert.deepEqual(started.length, 2);
});

test('local CI: Xcode\'s build folders for the run\'s worktree go with it, and no other', () => {
  const home = mkdtempSync(join(tmpdir(), 'marshal-dd-'));
  const dd = join(home, 'Library', 'Developer', 'Xcode', 'DerivedData');
  const plist = (ws) => `<?xml version="1.0"?><plist><dict><key>LastAccessedDate</key><date>2026-12-17</date><key>WorkspacePath</key><string>${ws}</string></dict></plist>`;
  for (const [name, ws] of [['Kit-aaa', '/r/.claude/worktrees/ci-x1/Apps/Kit.xcodeproj'], ['Kit-bbb', '/r/Apps/Kit.xcodeproj'], ['Odd-ccc', null]]) {
    mkdirSync(join(dd, name), { recursive: true });
    if (ws) writeFileSync(join(dd, name, 'info.plist'), plist(ws));
  }
  assert.deepEqual(L.dropDerivedData('/r/.claude/worktrees/ci-x1', home), ['Kit-aaa']);
  assert.deepEqual(readdirSync(dd).sort(), ['Kit-bbb', 'Odd-ccc']);
});
