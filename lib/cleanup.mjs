import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { prForBranch } from './github.mjs';
import { runIdOf, staleClaudeLock } from './git.mjs';

// Finished worktrees. Every run, and many of the owner's own sessions, work in a worktree under <repo>/.claude/worktrees,
// and nothing removed them once the work was in: on 2026-12-17 they held 2.4 GB across four repos. A worktree is finished
// when its pull request merged (or closed) with exactly the commits it holds, or, for a run, when the run ended without
// a pull request and holds nothing that is not pushed. Anything with changes, new files or commits of its own stays.
// Marshal moves its own runs' finished worktrees to the Trash (Settings > Projects); the owner's are listed for one OK.
// The Trash, not a delete: a worktree can hold ignored files (an .env, notes) that exist nowhere else. A Claude session's
// lock left behind after the session ended does not count (see staleClaudeLock).

const HOUR = 3_600_000;

const git = (cwd, args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 60_000 });
  return { ok: r.status === 0, out: (r.stdout || '').trim() };
};

// The linked worktrees under .claude/worktrees (never the main checkout), with their branch and commit.
export function worktrees(repo) {
  const r = git(repo, ['worktree', 'list', '--porcelain']);
  if (!r.ok) return [];
  return r.out.split(/\n\n+/).slice(1).map((block) => {
    const line = (k) => block.split('\n').find((l) => l.startsWith(`${k} `))?.slice(k.length + 1) ?? null;
    const lock = /^locked(?: (.*))?$/m.exec(block);
    return { path: line('worktree'), head: line('HEAD'), branch: line('branch')?.replace(/^refs\/heads\//, '') ?? null,
      locked: lock ? (lock[1] ?? '') : null, prunable: /\nprunable/.test(`\n${block}`) };
  }).filter((w) => w.path && w.path.includes('/.claude/worktrees/'));
}

// What a worktree holds that is not in git yet, and when it was last used.
function inspect(path) {
  const st = git(path, ['status', '--porcelain']);
  if (!st.ok) return null;
  const lines = st.out ? st.out.split('\n') : [];
  const dir = git(path, ['rev-parse', '--absolute-git-dir']).out;
  const touched = Math.max(0, ...['index', 'HEAD', 'logs/HEAD'].map((f) => { try { return statSync(join(dir, f)).mtimeMs; } catch { return 0; } }));
  return { changes: lines.length > 0, head: git(path, ['rev-parse', 'HEAD']).out, touched };
}

// Whether every commit in the worktree is in the pull request's last commit.
function inPr(repo, head, pr) {
  if (!pr?.headRefOid) return false;
  if (head === pr.headRefOid) return true;
  if (!git(repo, ['cat-file', '-e', `${pr.headRefOid}^{commit}`]).ok && pr.number) git(repo, ['fetch', '-q', 'origin', `pull/${pr.number}/head`]);
  return git(repo, ['merge-base', '--is-ancestor', head, pr.headRefOid]).ok;
}

const sizeKb = (path) => Number(spawnSync('du', ['-sk', path], { encoding: 'utf8', timeout: 120_000 }).stdout?.split('\t')[0]) || 0;

function judge(w, project, runs, now, prFor) {
  const keep = (why) => ({ verdict: 'keep', why });
  if (w.locked !== null && !staleClaudeLock(w.locked)) return keep(w.locked.startsWith('claude session') ? 'in use by a Claude session' : 'locked');
  if (!w.branch) return keep('not on a branch');
  const info = inspect(w.path);
  if (!info) return keep('git cannot read it');
  if (info.changes) return keep('has changes or new files');
  const id = runIdOf(basename(w.path));
  const run = id ? runs.find((r) => r.id === id && r.project === project.id) : null;
  if (run?.status === 'running') return keep('its run is still running');
  let pr = null;
  try { pr = prFor(project, w.branch); } catch { return keep('GitHub did not answer'); }
  let found;
  if (pr?.state === 'MERGED' || pr?.state === 'CLOSED') {
    if (!inPr(project.path, info.head, pr)) return keep('has commits not in its pull request');
    found = { verdict: run ? 'auto' : 'ask', why: pr.state === 'MERGED' ? 'pull request merged' : 'pull request closed without merging', pr: pr.url };
    if (pr.state === 'CLOSED') found.verdict = 'ask';
  } else if (pr) return keep('its pull request is open');
  else if (run && run.status !== 'running' && !run.prUrl && git(w.path, ['rev-list', '--count', 'HEAD', '--not', '--remotes']).out === '0') {
    found = { verdict: 'auto', why: 'run ended without a pull request', pr: null };
  } else return keep('no pull request found');
  const grace = found.verdict === 'auto' ? HOUR : 24 * HOUR;
  if (now - info.touched < grace) return keep(found.verdict === 'auto' ? 'used in the last hour' : 'used in the last day');
  return { ...found, head: info.head };
}

// Every worktree of every code project, with what Marshal may do with it: auto (its own run's, finished), ask (his, finished)
// or keep (and why).
export function scanLeftovers({ projects, runs = [], now = new Date(), prFor = (p, branch) => prForBranch(p.repo, branch) }) {
  const out = [];
  for (const project of projects) {
    if (project.kind !== 'code' || !project.path || !isAbsolute(project.path) || !existsSync(project.path)) continue;
    for (const w of worktrees(project.path)) {
      if (w.prunable) continue;
      const v = judge(w, project, runs, now, prFor);
      out.push({ project: project.id, repoPath: project.path, path: w.path, branch: w.branch, pr: null, ...v,
        kb: v.verdict === 'keep' ? 0 : sizeKb(w.path) });
    }
  }
  return out;
}

// Finder's Trash: the trash command (macOS 15 and later), else a plain move into ~/.Trash.
export function toTrash(path) {
  if (spawnSync('trash', [path], { timeout: 120_000 }).status === 0) return;
  const bin = join(homedir(), '.Trash');
  mkdirSync(bin, { recursive: true });
  renameSync(path, join(bin, `${basename(path)}-${Date.now()}`));
}

// Moves one finished worktree to the Trash and deletes its branch, after checking again that nothing changed since the
// scan. Returns whether it did.
export function removeWorktree(item, { trash = toTrash } = {}) {
  if (!['auto', 'ask'].includes(item?.verdict) || !item.path?.includes('/.claude/worktrees/') || !existsSync(item.path)) return false;
  const now = inspect(item.path);
  if (!now || now.changes || now.head !== item.head) return false;
  const lock = worktrees(item.repoPath).find((w) => w.path === item.path)?.locked ?? null;
  if (lock !== null) {
    if (!staleClaudeLock(lock)) return false;
    git(item.repoPath, ['worktree', 'unlock', item.path]);
  }
  try { trash(item.path); } catch { return false; }
  git(item.repoPath, ['worktree', 'prune']);
  const still = worktrees(item.repoPath).some((w) => w.branch === item.branch);
  if (item.branch && !still) git(item.repoPath, ['branch', '-D', item.branch]);
  return true;
}

export const size = (kb) => (kb >= 1e6 ? `${(kb / 1e6).toFixed(1)} GB` : kb >= 1e3 ? `${Math.round(kb / 1e3)} MB` : `${kb} KB`);

// One quiet line on Today for the owner's finished worktrees: no ping, cleared with one OK.
export function tidyWaiting(leftovers = []) {
  const ask = leftovers.filter((x) => x.verdict === 'ask');
  if (!ask.length) return [];
  const kb = ask.reduce((n, x) => n + (x.kb || 0), 0);
  const id = createHash('sha1').update(ask.map((x) => x.path).sort().join('\n')).digest('hex').slice(0, 10);
  return [{ key: `tidy:${id}`, kind: 'fyi', batch: true,
    text: `${ask.length} finished worktree${ask.length === 1 ? ' takes' : 's take'} ${size(kb)}: their pull requests are done and nothing in them is unsaved`,
    more: [...ask.map((x) => `${x.project}: ${basename(x.path)} (${x.why}, ${size(x.kb || 0)})`),
      'Move to Trash puts them in the Trash and deletes their branches. Anything with changes, new files or unpushed commits is never listed.'].join('\n') }];
}
