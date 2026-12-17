import { openSync, readSync, closeSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readJson, writeJson } from './store.mjs';
import { zoneDay } from './dispatch.mjs';
import { paths } from './paths.mjs';

export function family(model = '') {
  for (const f of ['fable', 'opus', 'sonnet', 'haiku']) if (model.includes(f)) return f;
  return 'other';
}

function listJsonl(dir, sinceMs) {
  let names = [];
  try {
    names = readdirSync(dir, { recursive: true });
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.jsonl'))
    .map((n) => join(dir, n))
    .filter((f) => {
      try {
        return statSync(f).mtimeMs >= sinceMs;
      } catch {
        return false;
      }
    });
}

// Reads only the bytes added since the last call, bucketing tokens per local day and model family.
function scanFile(file, entry) {
  const e = entry || { offset: 0, lastId: null, days: {} };
  const size = statSync(file).size;
  if (size < e.offset) Object.assign(e, { offset: 0, lastId: null, days: {} });
  if (size === e.offset) return e;
  const fd = openSync(file, 'r');
  const chunk = Buffer.alloc(8 * 1024 * 1024);
  let pos = e.offset;
  let carry = '';
  try {
    while (pos < size) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, size - pos), pos);
      if (n <= 0) break;
      pos += n;
      const lines = (carry + chunk.toString('utf8', 0, n)).split('\n');
      carry = lines.pop();
      for (const line of lines) {
        if (!line.includes('"usage"')) continue;
        let d;
        try {
          d = JSON.parse(line);
        } catch {
          continue;
        }
        const m = d.message;
        if (d.type !== 'assistant' || !m?.usage || !d.timestamp) continue;
        if (m.id && m.id === e.lastId) continue;
        e.lastId = m.id || null;
        const day = zoneDay(new Date(d.timestamp));
        const fam = family(m.model);
        const b = ((e.days[day] ||= {})[fam] ||= { input: 0, output: 0 });
        b.input += (m.usage.input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0);
        b.output += m.usage.output_tokens || 0;
      }
    }
  } finally {
    closeSync(fd);
  }
  e.offset = pos - Buffer.byteLength(carry);
  return e;
}

export function weeklyUsage(since, { dir = join(homedir(), '.claude', 'projects'), cacheFile = paths().usageCache } = {}) {
  const cache = readJson(cacheFile, {});
  const sinceDay = zoneDay(since);
  const totals = {};
  const recent = listJsonl(dir, since.getTime());
  const keepFrom = zoneDay(new Date(since.getTime() - 86_400_000));
  for (const file of recent) {
    try {
      cache[file] = scanFile(file, cache[file]);
    } catch {
      continue;
    }
  }
  for (const [file, e] of Object.entries(cache)) {
    for (const day of Object.keys(e.days)) if (day < keepFrom) delete e.days[day];
    if (!recent.includes(file)) {
      delete cache[file];
      continue;
    }
    for (const [day, fams] of Object.entries(e.days)) {
      if (day < sinceDay) continue;
      for (const [fam, v] of Object.entries(fams)) {
        const t = (totals[fam] ||= { input: 0, output: 0 });
        t.input += v.input;
        t.output += v.output;
      }
    }
  }
  writeJson(cacheFile, cache);
  return totals;
}
