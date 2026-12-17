import { spawnSync } from 'node:child_process';

const git = (args) => spawnSync('git', args, { encoding: 'utf8', timeout: 60_000 });

export function parseWorktrees(porcelain) {
  return porcelain
    .split('\n\n')
    .map((block) => ({
      path: /^worktree (.+)$/m.exec(block)?.[1],
      branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] || null,
    }))
    .filter((w) => w.path);
}

// Removes a run's worktree only when it has no uncommitted work. The branch is force-deleted only
// when its PR merged; otherwise `git branch -d` refuses to drop unmerged commits.
export function removeRunWorktree(repoPath, runId, { prMerged }) {
  const list = git(['-C', repoPath, 'worktree', 'list', '--porcelain']);
  if (list.status !== 0) return 'no-repo';
  const wt = parseWorktrees(list.stdout).find((w) => w.path.endsWith(`/marshal-${runId}`));
  if (!wt) return 'none';
  if (git(['-C', wt.path, 'status', '--porcelain']).stdout.trim()) return 'dirty';
  if (git(['-C', repoPath, 'worktree', 'remove', wt.path]).status !== 0) return 'failed';
  if (wt.branch) git(['-C', repoPath, 'branch', prMerged ? '-D' : '-d', wt.branch]);
  return 'removed';
}
