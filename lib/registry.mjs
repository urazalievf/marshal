import { existsSync } from 'node:fs';
import { paths, expandHome } from './paths.mjs';
import { readJson, writeJson } from './store.mjs';

const FLAGS = new Set(['active', 'autopilot', 'autoMerge']);
// Set in projects.json. "locked": every PR there waits for the owner, whatever the settings say (money, clients, anything
// that trades). "ownerOnly": someone the owner shares Marshal with never merges or starts work there (Marshal itself and its rules).
const flagOf = (id, key) => {
  try { return loadProjects().find((p) => p.id === id)?.[key] === true; } catch { return false; }
};
export const autoMergeLocked = (id) => flagOf(id, 'locked');
export const ownerOnly = (id) => flagOf(id, 'locked') || flagOf(id, 'ownerOnly');
const norm = (s) => String(s).trim().toLowerCase();

export function loadProjects(file = paths().projects) {
  // No list yet (a new install before marshal setup): no projects. A list that exists but cannot be read still stops Marshal.
  if (!existsSync(file)) return [];
  const base = readJson(file, null);
  if (!Array.isArray(base)) throw new Error(`cannot read registry ${file}`);
  const overrides = readJson(paths().overrides, {});
  const vault = paths().vault;
  return base.map((p) => ({
    ...p,
    ...(overrides[p.id] || {}),
    path: p.path === 'vault' ? vault : expandHome(p.path),
  }));
}

export function findProject(projects, text) {
  const t = norm(text);
  return (
    projects.find((p) => norm(p.id) === t || norm(p.name) === t || (p.aliases || []).some((a) => norm(a) === t)) ||
    null
  );
}

export function setFlag(id, key, value) {
  if (!FLAGS.has(key)) throw new Error(`unknown flag: ${key}`);
  const project = loadProjects().find((p) => p.id === id);
  if (!project) throw new Error(`unknown project: ${id}`);
  if (key === 'autoMerge' && value && autoMergeLocked(id)) throw new Error(`${project.name} always waits for you to merge`);
  const file = paths().overrides;
  const all = readJson(file, {});
  all[id] = { ...(all[id] || {}), [key]: Boolean(value) };
  writeJson(file, all);
}
