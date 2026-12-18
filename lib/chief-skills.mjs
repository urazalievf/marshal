import { openSync, readSync, closeSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { readJson } from './store.mjs';

// What the chief can run with a slash: its skills and commands, by name and one line about each. Only the frontmatter at the
// top of each file is read, never the rest of it. A folder that is not there is skipped.

const NAME = /^[A-Za-z0-9][\w.:-]{0,80}$/;
const HEAD = 8 * 1024;
// Claude Code's own commands the console may send. /clear is left out: it starts a new conversation the console cannot follow.
export const BUILT_IN = [{ name: 'compact', description: 'Summarize the conversation so far to free up room', group: 'Claude Code' }];

// The frontmatter between the first two "---" lines, as plain keys. Only a file's first 8 KB is read.
export function frontmatter(file) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(HEAD);
    const n = readSync(fd, buf, 0, HEAD, 0);
    const text = buf.subarray(0, n).toString('utf8').replace(/\r\n?/g, '\n');
    if (!text.startsWith('---\n')) return {};
    const end = text.indexOf('\n---', 4);
    if (end < 0) return {};
    return parseYamlish(text.slice(4, end));
  } catch {
    return {};
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Enough YAML for a name and a description: "key: value", quoted values, and ">" or "|" blocks on the indented lines below.
function parseYamlish(text) {
  const out = {};
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    let v = m[2].trim();
    if (/^[>|][-+]?$/.test(v) || v === '') {
      const more = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || !lines[i + 1].trim())) more.push(lines[++i].trim());
      v = more.filter(Boolean).join(' ');
    } else if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'");
    out[m[1]] = v;
  }
  return out;
}

const oneLine = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 240);
const dirs = (dir) => { try { return readdirSync(dir).filter((f) => !f.startsWith('.')).map((f) => join(dir, f)); } catch { return []; } };
const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };
const isDir = (f) => { try { return statSync(f).isDirectory(); } catch { return false; } };

// skills/<name>/SKILL.md: the name from its frontmatter, else the folder's. A skill marked "user-invocable: false" is the
// model's own and has no slash.
function skillsIn(dir, prefix, group) {
  return dirs(dir).filter(isDir).map((d) => {
    const file = join(d, 'SKILL.md');
    if (!isFile(file)) return null;
    const fm = frontmatter(file);
    if (String(fm['user-invocable']).toLowerCase() === 'false') return null;
    return { name: `${prefix}${fm.name || basename(d)}`, description: oneLine(fm.description), group };
  }).filter(Boolean);
}

// commands/<name>.md, and commands/<folder>/<name>.md as "folder:name".
function commandsIn(dir, prefix, group) {
  const out = [];
  for (const f of dirs(dir)) {
    if (isDir(f)) {
      for (const g of dirs(f)) if (g.endsWith('.md') && isFile(g)) out.push([`${basename(f)}:${basename(g, '.md')}`, g]);
    } else if (f.endsWith('.md') && isFile(f)) out.push([basename(f, '.md'), f]);
  }
  return out.map(([name, file]) => ({ name: `${prefix}${name}`, description: oneLine(frontmatter(file).description), group }));
}

const enabledIn = (file) => readJson(file, {})?.enabledPlugins || {};

// The plugins on: installed for everyone and switched on in the user settings, or installed for the chief's own folder and
// switched on there.
function plugins(home, cwd) {
  const installed = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json'), {})?.plugins || {};
  const user = enabledIn(join(home, '.claude', 'settings.json'));
  const here = cwd ? { ...enabledIn(join(cwd, '.claude', 'settings.json')), ...enabledIn(join(cwd, '.claude', 'settings.local.json')) } : {};
  const out = [];
  for (const [key, list] of Object.entries(installed)) {
    for (const p of Array.isArray(list) ? list : [list]) {
      if (!p?.installPath) continue;
      const on = p.scope === 'user' ? user[key] === true : p.projectPath && p.projectPath === cwd && (here[key] ?? user[key]) === true;
      if (on) { out.push({ name: key.split('@')[0], path: p.installPath }); break; }
    }
  }
  // Plugins that come with the Claude account sit in plugins/synced/<bucket>/<folder>, each with a .meta.json beside it, and are
  // on unless the settings switch "<name>@synced" off.
  for (const bucket of dirs(join(home, '.claude', 'plugins', 'synced')).filter(isDir)) {
    for (const p of dirs(bucket).filter(isDir)) {
      if (!isFile(`${p}.meta.json`)) continue;
      const name = String(readJson(join(p, '.claude-plugin', 'plugin.json'), {})?.name || basename(p).replace(/~.*$/, ''));
      if (NAME.test(name) && user[`${name}@synced`] !== false && !out.some((x) => x.name === name)) out.push({ name, path: p });
    }
  }
  return out;
}

// Everything, Claude Code's own first, then the user's, the chief folder's and the plugins'. The first of a name wins.
export function listCommands({ home = homedir(), cwd = null } = {}) {
  const all = [
    ...BUILT_IN,
    ...skillsIn(join(home, '.claude', 'skills'), '', 'Your skills'),
    ...commandsIn(join(home, '.claude', 'commands'), '', 'Your commands'),
    ...(cwd ? [...skillsIn(join(cwd, '.claude', 'skills'), '', 'This project'), ...commandsIn(join(cwd, '.claude', 'commands'), '', 'This project')] : []),
    ...plugins(home, cwd).flatMap((p) => [...skillsIn(join(p.path, 'skills'), `${p.name}:`, 'Plugins'), ...commandsIn(join(p.path, 'commands'), `${p.name}:`, 'Plugins')]),
  ];
  const seen = new Set();
  return all.filter((c) => NAME.test(c.name) && !seen.has(c.name) && seen.add(c.name));
}

// The name a message starts with, when it is one of these: "/name" then a space or the end.
export function commandOf(text, list) {
  const m = /^\/([A-Za-z0-9][\w.:-]{0,80})(?:\s|$)/.exec(String(text || '').trim());
  return m && list.some((c) => c.name === m[1]) ? m[1] : null;
}

