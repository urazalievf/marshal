import { spawnSync } from 'node:child_process';
import { existsSync, symlinkSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { labels } from './paths.mjs';
import { OLD } from './legacy.mjs';

// The jobs run this checkout's code, so a merged PR goes live only when the checkout moves. On main, a clean
// checkout fast-forwards; on a branch (a build tried out before merge), Marshal hands itself back to main once merged.
export function updateDecision({ branch, clean, behind = 0, merged = false }) {
  if (!clean) return 'none';
  if (branch === 'main') return behind > 0 ? 'pull' : 'none';
  return merged ? 'handoff' : 'none';
}

export const mainRoot = (root) => root.split('/.claude/worktrees/')[0];

const git = (cwd, args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 60_000 });

function restartConsole() {
  const label = labels().console;
  if (existsSync(join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`)))
    spawnSync('launchctl', ['kickstart', '-k', `gui/${process.getuid()}/${label}`]);
}

// The launchd jobs run `~/.local/bin/marshal`, so taking code live from another checkout is re-pointing that link:
// nothing is unloaded or reinstalled while the check that does it is running.
function relink(link, target) {
  const tmp = `${link}.next`;
  try { unlinkSync(tmp); } catch { /* none */ }
  symlinkSync(target, tmp);
  renameSync(tmp, link);
}

export function selfUpdate(root, { log = () => {}, link = join(homedir(), '.local', 'bin', 'marshal'),
  restart = restartConsole } = {}) {
  if (git(root, ['fetch', '-q', 'origin', 'main']).status !== 0) return 'offline';
  const state = (dir) => ({
    branch: git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim(),
    clean: !git(dir, ['status', '--porcelain', '--untracked-files=no']).stdout.trim(),
  });
  const here = state(root);
  const behind = Number(git(root, ['rev-list', '--count', 'HEAD..origin/main']).stdout.trim() || 0);
  const merged = here.branch !== 'main' && git(root, ['merge-base', '--is-ancestor', 'HEAD', 'origin/main']).status === 0;
  const d = updateDecision({ ...here, behind, merged });
  if (d === 'pull') {
    if (git(root, ['merge', '-q', '--ff-only', 'origin/main']).status !== 0) return 'none';
    restart();
    log(`updated Marshal to ${git(root, ['rev-parse', '--short', 'HEAD']).stdout.trim()}`);
  } else if (d === 'handoff') {
    const main = mainRoot(root);
    const m = state(main);
    if (main === root || m.branch !== 'main' || !m.clean) return 'none';
    if (git(main, ['merge', '-q', '--ff-only', 'origin/main']).status !== 0) return 'none';
    relink(link, join(main, 'bin', 'marshal.mjs'));
    // The jobs of a Mac set up before the rename run the old link until the next install.
    const old = OLD.command && join(dirname(link), OLD.command);
    if (old && existsSync(old)) relink(old, join(main, 'bin', `${OLD.command}.mjs`));
    restart();
    log(`merged: Marshal now runs from ${main}`);
  }
  return d;
}
