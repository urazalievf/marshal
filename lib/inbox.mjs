import { readFileSync, writeFileSync } from 'node:fs';

const OPEN = /^\s*- \[ \] (.+?)\s*$/;

export function parseInbox(text) {
  return text
    .split('\n')
    .map((raw) => ({ raw, m: OPEN.exec(raw) }))
    .filter((l) => l.m)
    .map((l) => ({ raw: l.raw, text: l.m[1] }));
}

// Ticks exactly one line, matched whole, so a hand edit elsewhere in the note is never touched.
export function markLine(text, raw, note) {
  const lines = text.split('\n');
  const i = lines.indexOf(raw);
  if (i === -1) return text;
  lines[i] = `${raw.replace('- [ ]', '- [x]').trimEnd()} → ${note}`;
  return lines.join('\n');
}

// A missing note is normal (nothing written yet); any other read error is a problem worth showing.
export function readInbox(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

// Re-reads the note right before writing, so edits made since the tick started are kept.
export function markInInbox(file, raw, note) {
  let now = null;
  try {
    now = readInbox(file);
  } catch {
    return false;
  }
  if (now === null) return false;
  const next = markLine(now, raw, note);
  if (next === now) return false;
  writeFileSync(file, next);
  return true;
}
