import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Only he can read these files: they hold what was found in his mail, notes and accounts.
export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, file);
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The check, the console, the life pass and the marshal command are separate processes and can write at the same moment.
// A lock older than staleMs is a crashed process's; only the owner removes its own.
export function withLock(file, fn, { waitMs = 60_000, staleMs = 20 * 60_000, busy = 'busy; try again', pauseMs = 100 } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  const deadline = Date.now() + waitMs;
  const token = `${process.pid}-${Math.random().toString(36).slice(2)}`;
  for (;;) {
    try {
      writeFileSync(file, token, { flag: 'wx' });
      break;
    } catch {
      try {
        if (Date.now() - statSync(file).mtimeMs > staleMs) unlinkSync(file);
      } catch { /* gone already */ }
      if (Date.now() > deadline) throw new Error(busy);
      sleep(pauseMs);
    }
  }
  try {
    return fn();
  } finally {
    try {
      if (readFileSync(file, 'utf8') === token) unlinkSync(file);
    } catch { /* already gone */ }
  }
}

// Read, change and write in one locked step, so no writer in another process is overwritten with a stale copy.
export const updateJson = (file, fallback, fn) => withLock(`${file}.lock`, () => {
  const value = fn(readJson(file, fallback));
  writeJson(file, value);
  return value;
}, { waitMs: 15_000, staleMs: 10_000, busy: 'Marshal is busy saving; try again', pauseMs: 10 });
