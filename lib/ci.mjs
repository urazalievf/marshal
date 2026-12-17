import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function parseCi(text, limit) {
  const m = /month ends near ([\d,]+) minutes, \$([\d,]+(?:\.\d+)?)/.exec(text || '');
  if (!m) return null;
  const projected = Number(m[1].replace(/,/g, ''));
  const dollars = Number(m[2].replace(/,/g, ''));
  return { projected, dollars, over75: projected >= limit || dollars > 0 };
}

export function ciStatus(limit) {
  const script = join(homedir(), '.claude', 'scripts', 'ci-minutes.mjs');
  const r = spawnSync('node', [script], { encoding: 'utf8', timeout: 90_000 });
  return parseCi(`${r.stdout || ''}`, limit);
}
