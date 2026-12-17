import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths, expandHome } from './paths.mjs';
import { readJson, updateJson, writeJson } from './store.mjs';

// `marshal setup`: the first run on a new Mac. It finds the git projects in a folder and writes the person's settings and
// project list into the data folder. Nothing here signs in anywhere: Claude Code and GitHub are signed in by the person.

const title = (s) => s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// owner/name from a GitHub remote in .git/config, or null.
function githubRepo(dir) {
  try {
    const cfg = readFileSync(join(dir, '.git', 'config'), 'utf8');
    const url = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(cfg)?.[1] || '';
    const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
    return m ? `${m[1]}/${m[2]}` : null;
  } catch {
    return null;
  }
}

// Every folder right under `root` that is a git checkout. One with a GitHub remote starts active; agents can open PRs
// there. Nothing starts on autopilot or merges by itself: the person turns that on per project.
export function scanProjects(root) {
  const dir = expandHome(root);
  if (!existsSync(dir)) throw new Error(`No folder at ${root}`);
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && existsSync(join(dir, d.name, '.git')))
    .map((d) => {
      const repo = githubRepo(join(dir, d.name));
      const name = repo ? title(repo.split('/')[1]) : title(d.name);
      return { id: slug(repo ? repo.split('/')[1] : d.name), name, aliases: [], kind: 'code', path: join(root, d.name), repo,
        active: repo !== null, autopilot: false, autoMerge: false };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function applySetup({ name, timezone, vault, projects } = {}) {
  if (timezone) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch { throw new Error(`No such time zone: ${timezone}. Use a name like America/New_York`); }
  }
  updateJson(paths().config, {}, (c) => ({ ...c, ...(name ? { name: String(name).slice(0, 60) } : {}), ...(timezone ? { timezone } : {}),
    ...(vault ? { vault: String(vault) } : {}) }));
  // With no notes folder of their own, notes go in one inside the data folder.
  if (!readJson(paths().config, {}).vault) mkdirSync(join(paths().home, 'notes'), { recursive: true });
  let count = 0;
  if (Array.isArray(projects)) {
    const file = join(paths().home, 'projects.json');
    const have = readJson(file, []);
    const ids = new Set(have.map((p) => p.id));
    const next = [...have, ...projects.filter((p) => !ids.has(p.id))];
    writeJson(file, next);
    count = next.length;
  }
  return { config: paths().config, projects: count };
}
