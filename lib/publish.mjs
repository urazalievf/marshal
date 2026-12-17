import { spawnSync } from 'node:child_process';
import { OLD, oldKeychain } from './legacy.mjs';

export const SHEET_RANGE = `${OLD.sheetTab || 'Marshal'}!A1:F80`;
const ROWS = 80;
const s = (v) => (v == null ? '' : String(v));

// The board as typed rows in the Coach sheet's Marshal tab. The board page, and anything else pointed at the sheet, reads this tab.
export function boardRows(b) {
  const rows = [['type', 'project', 'text', 'link', 'detail', 'when'],
    ['meta', '', s(b.generatedAtText), '', b.ci ? `ci ${b.ci.projected} ${b.ci.over75}` : '', s(b.loginExpires)]];
  for (const w of b.waiting.slice(0, 20)) rows.push(['waiting', s(w.project), s(w.text), s(w.url), s(w.key), '']);
  for (const r of b.running.slice(0, 10))
    rows.push(['running', s(r.project), s(r.instruction), '', `${r.kind} ${r.model}`, s(r.since)]);
  for (const p of b.projects)
    rows.push(['project', s(p.name), [p.active ? 'active' : 'parked', p.autopilot ? 'autopilot' : ''].filter(Boolean).join(' '),
      s(p.repoUrl), s(p.running || 0), '']);
  for (const r of b.recent.slice(0, 8))
    rows.push(['recent', s(r.project), s(r.summary), s(r.prUrl), `${r.status} ${r.kind}`, s(r.ended)]);
  for (const [k, v] of Object.entries(b.usage || {})) rows.push(['usage', k, s(v), '', '', '']);
  const out = rows.slice(0, ROWS).map((r) => r.map((c) => c.replace(/^[=+@-]/, "'$&")));
  while (out.length < ROWS) out.push(['', '', '', '', '', '']);
  return out;
}

export const keychain = (name) => {
  const r = spawnSync('security', ['find-generic-password', '-s', name, '-w'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};

const defaultPost = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body,
    redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  return r.json();
};

// Posts the board to the Coach feed web app, which writes the Marshal tab. No model call, no tokens.
export async function publish(board, { keychain: own = keychain, post = defaultPost } = {}) {
  const kc = (name) => own(name) || (oldKeychain(name) ? own(oldKeychain(name)) : null) || null;
  const url = kc('marshal-coach-feed-url');
  if (!url) return { ok: false, reason: 'no feed url in Keychain (marshal-coach-feed-url)' };
  try {
    const res = await post(url, JSON.stringify({ kind: OLD.feedKind || 'marshal', secret: kc('marshal-coach-secret'), rows: boardRows(board) }));
    return res?.ok ? { ok: true } : { ok: false, reason: res?.error || 'refused' };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}
