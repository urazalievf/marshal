import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { OLD } from './legacy.mjs';

const git = (args) => spawnSync('git', args, { encoding: 'utf8', timeout: 60_000 });

export function parseWorktrees(porcelain) {
  return porcelain
    .split('\n\n')
    .map((block) => ({
      path: /^worktree (.+)$/m.exec(block)?.[1],
      branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] || null,
      locked: /^locked(?: (.*))?$/m.exec(block) ? (/^locked(?: (.*))?$/m.exec(block)[1] ?? '') : null,
    }))
    .filter((w) => w.path);
}

// Claude Code locks a session's worktree ("claude session <name> (pid N start <time>)") and leaves the lock there when the
// session ends, and git will not remove a locked worktree. Such a lock is stale once that process is gone, or its pid now
// belongs to a program that started at another time. Any other lock is someone's on purpose and never stale.
export function staleClaudeLock(reason, { started = (pid) => spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).stdout || '' } = {}) {
  const m = /^claude session .* \(pid (\d+) start (.+)\)$/.exec(String(reason ?? '').trim());
  if (!m) return false;
  const flat = (t) => String(t).trim().replace(/\s+/g, ' ');
  const now = flat(started(Number(m[1])));
  return !now || now !== flat(m[2]);
}

// Removes a run's worktree only when it has no uncommitted work. The branch is force-deleted only
// when its PR merged; otherwise `git branch -d` refuses to drop unmerged commits.
// A run's worktree folder is marshal-<runId> (marshal-<runId> before the rename); anything else is not a run's.
export function runIdOf(name) {
  for (const p of ['marshal-', OLD.runPrefix].filter(Boolean)) {
    if (name.startsWith(p) && /^[a-z0-9]+$/.test(name.slice(p.length))) return name.slice(p.length);
  }
  return null;
}

export function removeRunWorktree(repoPath, runId, { prMerged }) {
  const list = git(['-C', repoPath, 'worktree', 'list', '--porcelain']);
  if (list.status !== 0) return 'no-repo';
  const wt = parseWorktrees(list.stdout).find((w) => runIdOf(basename(w.path)) === runId);
  if (!wt) return 'none';
  if (git(['-C', wt.path, 'status', '--porcelain']).stdout.trim()) return 'dirty';
  if (wt.locked !== null) {
    if (!staleClaudeLock(wt.locked)) return 'locked';
    git(['-C', repoPath, 'worktree', 'unlock', wt.path]);
  }
  if (git(['-C', repoPath, 'worktree', 'remove', wt.path]).status !== 0) return 'failed';
  if (wt.branch) git(['-C', repoPath, 'branch', prMerged ? '-D' : '-d', wt.branch]);
  return 'removed';
}
