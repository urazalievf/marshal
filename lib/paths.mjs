import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { oldHome, oldNotes } from './legacy.mjs';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const expandHome = (p) => (p && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

// config.json, read here without the store so paths stay free of imports. Read again only when the file changed.
let seen = { key: null, value: {} };
export function readConfig(home = dataHome()) {
  const file = join(home, 'config.json');
  let key = `${file}:none`;
  try { const st = statSync(file); key = `${file}:${st.mtimeMs}:${st.size}`; } catch { /* none yet */ }
  if (seen.key === key) return seen.value;
  let value = {};
  try { value = JSON.parse(readFileSync(file, 'utf8')) || {}; } catch { /* none yet, or being written */ }
  seen = { key, value };
  return value;
}

const dataHome = () => process.env.MARSHAL_HOME || oldHome() || join(homedir(), 'Library', 'Application Support', 'marshal');

// The launchd jobs' names: config.json "launchdLabel", else local.marshal. Changing it on a Mac where Marshal runs leaves the old
// jobs loaded, so it is set once, before the first install.
export function labels(cfg = readConfig()) {
  const base = /^[A-Za-z0-9][\w.-]{2,80}$/.test(cfg.launchdLabel || '') ? cfg.launchdLabel : 'local.marshal';
  return { tick: base, console: `${base}.console` };
}

export function paths() {
  const home = dataHome();
  // The notes folder (an Obsidian vault works): MARSHAL_VAULT, then config.json "vault", then a folder in the data folder.
  const vault = process.env.MARSHAL_VAULT || expandHome(readConfig(home).vault) || join(home, 'notes');
  // Marshal's own notes in it (brief, inbox, decisions): Projects/Marshal.
  const notes = join(vault, oldNotes(vault)?.dir || join('Projects', 'Marshal'));
  return {
    home,
    vault,
    notes,
    state: join(home, 'state.json'),
    runs: join(home, 'runs.json'),
    results: join(repoRoot.split('/.claude/worktrees/')[0], '.results'),
    logs: join(home, 'logs'),
    lock: join(home, 'tick.lock'),
    config: join(home, 'config.json'),
    overrides: join(home, 'overrides.json'),
    usageCache: join(home, 'usage-cache.json'),
    history: join(home, 'history.json'),
    plans: join(home, 'plans'),
    pipelines: join(home, 'pipelines.json'),
    leftovers: join(home, 'leftovers.json'),
    reports: join(home, 'reports'),
    chief: join(home, 'chief'),
    planLock: join(home, 'plan.lock'),
    life: join(home, 'life.json'),
    lifeLock: join(home, 'life.lock'),
    deadlines: join(home, 'deadlines.json'),
    activity: join(home, 'activity.jsonl'),
    brief: process.env.MARSHAL_BRIEF || join(notes, 'brief.md'),
    inbox: process.env.MARSHAL_INBOX || join(notes, 'inbox.md'),
    // The project list lives with the rest of a person's data; the repo's copy is only the fallback.
    projects: existsSync(join(home, 'projects.json')) ? join(home, 'projects.json') : process.env.MARSHAL_PROJECTS || join(repoRoot, 'projects.json'),
    models: join(repoRoot, 'models.json'),
  };
}
