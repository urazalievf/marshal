import { mkdirSync, writeFileSync, readdirSync, rmSync, statSync, realpathSync } from 'node:fs';
import { join, extname, sep } from 'node:path';
import { chiefDirs } from './chief.mjs';
import { day, addDays } from './when.mjs';

// Files he gives the chief from the console: kept in MARSHAL_HOME/chief/uploads/<day>/<name>, readable by him only and never
// executable, and named in the message so the chief opens them with its own tools. Marshal never runs or serves them. A day's
// folder goes after 30 days.

export const MAX_UPLOAD = 20 * 1024 * 1024;
export const MAX_FILES = 10;
export const KEEP_DAYS = 30;
const DAY_DIR = /^\d{4}-\d{2}-\d{2}$/;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// A name that is safe as one file in one folder, and in a shell command the chief writes: the last part of whatever path came
// with it, letters, digits, dots, dashes and underscores only, no leading dot, at most 120 characters with its extension kept.
export function safeName(name) {
  let n = String(name ?? '').normalize('NFC').split(/[\\/]/).pop()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-{2,}/g, '-').replace(/-+\./g, '.').replace(/^[.-]+/, '').replace(/[.-]+$/, '');
  if (!n) n = 'file';
  if (n.length > 120) {
    const ext = extname(n).slice(0, 16);
    n = `${n.slice(0, 120 - ext.length)}${ext}`;
  }
  return n;
}

export const uploadsDir = () => chiefDirs().uploads;

// Day folders older than KEEP_DAYS go, with what is in them. Anything else in the folder is left alone.
export function tidyUploads(now = new Date(), dir = uploadsDir()) {
  const oldest = addDays(day(now), -KEEP_DAYS);
  let removed = 0;
  let list = [];
  try { list = readdirSync(dir); } catch { return 0; }
  for (const d of list) {
    if (DAY_DIR.test(d) && d < oldest) {
      rmSync(join(dir, d), { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}

// Keeps one uploaded file and says where. A name already taken that day gets -2, -3 and so on.
export function saveUpload(body, name, { now = new Date() } = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body || '');
  if (!buf.length) throw fail('That file is empty');
  if (buf.length > MAX_UPLOAD) throw fail('That file is over 20 MB', 413);
  const dir = uploadsDir();
  tidyUploads(now, dir);
  const folder = join(dir, day(now));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const safe = safeName(name);
  const ext = extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  for (let i = 1; i < 1000; i++) {
    const file = join(folder, i === 1 ? safe : `${stem}-${i}${ext}`);
    try {
      writeFileSync(file, buf, { flag: 'wx', mode: 0o600 });
      return { path: file, name: file.slice(folder.length + 1), size: buf.length };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw fail('Too many files with that name today');
}

// The files a message may name: ones uploaded here, that are still there, at most MAX_FILES.
export function attachable(list) {
  if (!Array.isArray(list) || !list.length) return [];
  if (list.length > MAX_FILES) throw fail(`At most ${MAX_FILES} files in one message`);
  let root;
  try { root = realpathSync(uploadsDir()); } catch { throw fail('That file is not one you attached here'); }
  const out = [];
  for (const p of list) {
    let real;
    try {
      real = realpathSync(String(p));
      if (!statSync(real).isFile()) throw new Error('not a file');
    } catch {
      throw fail('An attached file is gone. Attach it again.');
    }
    if (!real.startsWith(root + sep)) throw fail('That file is not one you attached here');
    if (!out.includes(real)) out.push(real);
  }
  return out;
}

// The lines the chief reads the files from, after his words.
export const withFiles = (text, files) => [String(text || '').trim() || (files.length > 1 ? 'Have a look at these files.' : 'Have a look at this file.'),
  ...(files.length ? ['', ...files.map((f) => `Attached: ${f}`)] : [])].join('\n');
