import { appendFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, statSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { paths } from './paths.mjs';
import { oldNotes } from './legacy.mjs';
import { withLock } from './store.mjs';
import { get, owner } from './settings.mjs';
import { tz, day, zoneLabel } from './when.mjs';
import { AREAS } from './areas.mjs';

// Every decision made in Marshal, by him, by someone he shares it with, or by Marshal on its own: answers, approvals, merges, what was
// dropped or done. Kept in Marshal's data folder, and added to one note in his vault, Projects/Marshal/decisions.md, with a tag per area.
// Only words Marshal or an agent wrote go there: a mail item is named by its kind and sender's domain, never by the mail's text.

const log = () => join(paths().home, 'decisions.jsonl');
export const notePath = () => join(paths().notes, 'decisions.md');
// The tag on each line: #marshal/<area>, or #marshal/<area> in a vault set up before the rename.
const tagOf = () => oldNotes(paths().vault)?.tag || 'marshal';
const head = (t = tagOf()) => ['---', 'type: log', `tags: [${t}]`, '---', '', '# Marshal decisions', '',
  'What was decided in Marshal, by whom and when, oldest first. Marshal adds a line for each decision; what you write here stays.',
  `Tags: ${['work (projects)', 'home', 'money', 'calendar', 'mail', 'career', 'health', 'coach'].map((a) => `#${t}/${a}`).join(', ')}.`, ''].join('\n');

const one = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const time = (d) => `${new Intl.DateTimeFormat('en-US', { timeZone: tz(), hour: 'numeric', minute: '2-digit' }).format(d)} ${zoneLabel(d)}`;
export const who = (person) => (person?.name && person.name !== 'the owner' ? person.name : owner() === 'the owner' ? 'Owner' : owner());

// The note's last day heading, read from its end only.
function lastHeading(file) {
  try {
    const size = statSync(file).size;
    const n = Math.min(size, 16_384);
    const buf = Buffer.alloc(n);
    const fd = openSync(file, 'r');
    readSync(fd, buf, 0, n, size - n);
    closeSync(fd);
    return [...buf.toString('utf8').matchAll(/^## (\d{4}-\d{2}-\d{2})$/gm)].at(-1)?.[1] || null;
  } catch {
    return null;
  }
}

// Titles and answers are shown as written, never as a link, picture, embed, tag or HTML in the note.
const md = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_[\]()|!#~=$^%{}]/g, '\\$&');
export const lineFor = (d, at) => {
  const t = tagOf();
  const tag = AREAS.some((a) => a.id === d.area) ? `#${t}/${d.area}` : `#${t}`;
  const link = /^https:\/\/[^\s()<>]+$/.test(d.url || '') ? ` ([link](${d.url}))` : '';
  return `- ${time(at)} · ${md(d.by)} · ${tag}${d.project ? ` · ${md(d.project)}` : ''} · ${md(d.what)} → **${md(d.choice)}**${link}`;
};

// { what, choice, by, area, project, url }. Never throws: a decision is made whether or not the note could be written.
export function decide(d, now = new Date()) {
  const e = { at: now.toISOString(), what: one(d.what, 200), choice: one(d.choice, 160), by: one(d.by || who(), 40), area: d.area || 'work',
    ...(d.project ? { project: one(d.project, 40) } : {}), ...(d.url ? { url: one(d.url, 300) } : {}), ...(d.key ? { key: one(d.key, 300) } : {}) };
  try {
    mkdirSync(paths().home, { recursive: true });
    appendFileSync(log(), `${JSON.stringify(e)}\n`, { mode: 0o600 });
  } catch { /* the data folder is gone: nothing else to do */ }
  // A test run never writes into the real vault.
  if (get('vault.decisions') && !(process.env.NODE_TEST_CONTEXT && !process.env.MARSHAL_VAULT)) {
    try {
      const file = notePath();
      if (existsSync(paths().vault)) {
        withLock(`${log()}.lock`, () => {
          mkdirSync(dirname(file), { recursive: true });
          const today = day(now);
          const start = existsSync(file) ? '' : head();
          const heading = lastHeading(file) === today ? '' : `\n## ${today}\n\n`;
          appendFileSync(file, `${start}${heading}${lineFor(e, now)}\n`);
        }, { waitMs: 5000, staleMs: 30_000 });
      }
    } catch { /* iCloud or the vault is not there now; the log above keeps it */ }
  }
  return e;
}

// One that may be seen twice (a merge Marshal made and then saw on GitHub) is kept the first time only.
export const decideOnce = (d, now = new Date()) => (d.key && recentDecisions(500).some((x) => x.key === d.key) ? null : decide(d, now));

export const recentDecisions = (n = 50) => {
  try {
    return readLines(log()).slice(-n).reverse();
  } catch {
    return [];
  }
};
const readLines = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
