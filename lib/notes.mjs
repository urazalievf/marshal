import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { paths } from './paths.mjs';
import { get } from './settings.mjs';

// Which notes each private area covers. Identity (keys, ID documents) and encrypted notes are never read by any agent.
export const AREAS = {
  career: { dirs: ['Areas/Work'], setting: 'privacy.career', match: (f) => !f.endsWith('.secret.md') },
  contracts: { dirs: ['Areas/Work'], setting: 'privacy.contracts', match: (f) => f.endsWith('.secret.md') },
  health: { dirs: ['Resources/Healthcare'], setting: 'privacy.health', match: () => true },
  immigration: { dirs: ['Areas/Immigration'], setting: 'privacy.immigration', match: () => true },
  finance: { dirs: ['Areas/Finance'], setting: 'privacy.finance', match: () => true },
};
const NEVER = ['Areas/Identity'];

function walk(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name.startsWith('.') || e.isSymbolicLink() ? []
      : e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : []));
  } catch {
    return [];
  }
}

// Newest notes first, up to a budget, so a prompt stays small.
export function readAreas(ids, { perNote = 6000, total = 60_000 } = {}) {
  const vault = paths().vault;
  const files = ids.filter((id) => AREAS[id] && get(AREAS[id].setting)).flatMap((id) => AREAS[id].dirs
    .flatMap((d) => walk(join(vault, d))).filter(AREAS[id].match).map((file) => ({ area: id, file })));
  const out = [];
  let left = total;
  for (const { area, file } of files.map((x) => ({ ...x, m: statSync(x.file).mtimeMs })).sort((a, b) => b.m - a.m)) {
    const name = relative(vault, file);
    if (left <= 0 || NEVER.some((n) => name.startsWith(n))) continue;
    const text = readFileSync(file, 'utf8').slice(0, Math.min(perNote, left));
    left -= text.length;
    out.push({ area, name, text });
  }
  return out;
}

// The vault's folders the chief may work in. A shell search is allowed inside a working folder, whatever lies deeper, so
// a folder that holds something closed is left out, and so is the vault itself.
export function openFolders() {
  const root = paths().vault;
  const shut = [...NEVER, ...Object.values(AREAS).filter((a) => !get(a.setting)).flatMap((a) => a.dirs)];
  const list = (dir) => {
    try {
      return readdirSync(join(root, dir), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => join(dir, e.name)).sort();
    } catch {
      return [];
    }
  };
  const split = new Set([...NEVER, ...Object.values(AREAS).flatMap((a) => a.dirs)].map((d) => d.split('/')[0]));
  return list('').flatMap((d) => (split.has(d) ? list(d) : [d])).filter((d) => !shut.includes(d)).map((d) => join(root, d));
}

// Deny rules for the chief's own session, from the same switches.
export function blockedPaths() {
  const root = `/${paths().vault}`;
  return [...NEVER.map((d) => `${root}/${d}/**`), `${root}/**/*.mdenc`,
    ...Object.values(AREAS).filter((a) => !get(a.setting)).flatMap((a) => a.dirs.map((d) =>
      (a.setting === 'privacy.contracts' ? `${root}/${d}/**/*.secret.md` : `${root}/${d}/**`)))];
}
