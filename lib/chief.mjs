import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, unlinkSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { randomBytes } from 'node:crypto';
import { paths } from './paths.mjs';
import { readJson, withLock } from './store.mjs';

// The chief is the tmux session "marshal": Claude Code with Remote Control (his phone). The console writes his messages into
// chief/inbox, and Marshal types them into the session as soon as it is idle.

export const MAX_MESSAGE = 8000;
const PERMISSION_TTL = 15 * 60_000;
export const REQUEST_ID = /^[A-Za-z0-9_-]{1,80}$/;
// tmux matches -t by prefix unless it starts with '='; panes need the trailing ':'.
export const SESSION = '=marshal';
export const PANE = '=marshal:';

export function chiefDirs() {
  const base = paths().chief;
  return { base, inbox: join(base, 'inbox'), permissions: join(base, 'permissions'), answers: join(base, 'answers'),
    session: join(base, 'session.json'), sent: join(base, 'sent.json'), typed: join(base, 'typed.json') };
}

export function ensureDirs(dirs = chiefDirs()) {
  for (const d of [dirs.inbox, dirs.permissions, dirs.answers]) mkdirSync(d, { recursive: true, mode: 0o700 });
  return dirs;
}

const writePrivate = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600 });

// Reads a dropped file and removes it, so each message or answer is handled once.
export function takeFile(file) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'));
    unlinkSync(file);
    return v;
  } catch {
    try { unlinkSync(file); } catch { /* gone */ }
    return null;
  }
}

export const jsonFiles = (dir) => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => join(dir, f));
  } catch {
    return [];
  }
};

export function dropMessage(text, now = new Date()) {
  const t = String(text ?? '').trim();
  if (!t) throw new Error('Say something first');
  if (t.length > MAX_MESSAGE) throw new Error(`That message is too long (${MAX_MESSAGE} characters at most)`);
  const dirs = ensureDirs();
  const file = join(dirs.inbox, `${now.getTime()}-${randomBytes(3).toString('hex')}.json`);
  writePrivate(file, { text: t, at: now.toISOString() });
  return file;
}

export const queuedMessages = () => jsonFiles(chiefDirs().inbox).length;

export function pendingPermissions(now = new Date()) {
  return jsonFiles(chiefDirs().permissions).map((f) => readJson(f, null))
    .filter((x) => x && REQUEST_ID.test(x.request_id || '') && now - new Date(x.at) < PERMISSION_TTL).sort((a, b) => a.at.localeCompare(b.at));
}

export function answerPermission(id, behavior) {
  if (!['allow', 'deny'].includes(behavior)) throw new Error('Answer allow or deny');
  const dirs = chiefDirs();
  if (!REQUEST_ID.test(String(id)) || !existsSync(join(dirs.permissions, `${id}.json`))) throw new Error('No such request');
  writePrivate(join(ensureDirs().answers, `${id}.json`), { request_id: id, behavior });
  return { ok: true };
}

export const transcriptPath = (cwd, id, home = homedir()) =>
  join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`);

// ---------- the conversation, from the session transcript ----------

// Claude Code wraps a long paste in this.
const PASTED = /<pasted_content\b[^>]*>\n?([\s\S]*?)\n?<\/pasted_content\b[^>]*>/g;
const SYSTEM_TEXT = /^\s*<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|user-memory-input)\b/;

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n\n');
};

function activity(block) {
  const name = String(block.name || 'a tool');
  const input = block.input || {};
  if (name === 'Bash') return String(input.description || input.command || 'Ran a command').slice(0, 160);
  if (['Read', 'Edit', 'Write'].includes(name) && input.file_path) return `${name} ${basename(String(input.file_path))}`;
  if (name.startsWith('mcp__')) return `Used ${name.split('__').slice(1).join(' ')}`;
  return `Used ${name}`;
}

// Claude Code's transcript format is its own and can change: anything not recognised is skipped.
export function parseThread(text, sent = []) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    if (!raw.trim()) continue;
    let e;
    try {
      e = JSON.parse(raw);
    } catch {
      continue;
    }
    try {
      readEntry(e, out, sent);
    } catch {
      // one odd line never blanks the thread
    }
  }
  return out.map(({ msg, ...m }) => m);
}

// Only his own words count as his: typed here, in the console, or on the phone. Task
// notifications, compaction summaries and other machine-made user entries are skipped.
function readEntry(e, out, sent) {
  if (!e || e.isSidechain || !e.message || e.isCompactSummary) return;
  const at = e.timestamp || null;
  const id = e.uuid || `${out.length}`;
  if (e.type === 'user') {
    const origin = e.origin || {};
    if (e.isMeta || (origin.kind !== undefined && origin.kind !== 'human')) return;
    const t = textOf(e.message.content).replace(PASTED, '$1').trim();
    if (!t || SYSTEM_TEXT.test(t)) return;
    const mine = sent.find((x) => x.typed === t);
    out.push({ id, role: 'you', via: mine ? 'console' : 'chat', text: mine ? mine.text : t, at });
  } else if (e.type === 'assistant' && Array.isArray(e.message.content)) {
    for (const b of e.message.content) {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        const last = out[out.length - 1];
        if (last?.role === 'chief' && last.msg && last.msg === e.message.id) last.text += `\n\n${b.text.trim()}`;
        else out.push({ id, role: 'chief', text: b.text.trim(), at, msg: e.message.id || null });
      } else if (b?.type === 'tool_use') {
        out.push({ id: `${id}-${out.length}`, role: 'activity', text: activity(b), at });
      }
    }
  }
}

// The console asks every few seconds; the transcript is parsed again only when it changed.
let cache = { key: '', messages: [] };

export function readThread({ home = homedir(), limit = 200 } = {}) {
  const s = readJson(chiefDirs().session, null);
  if (!s?.sessionId || !s.cwd) return { sessionId: null, startedAt: null, messages: [] };
  const file = transcriptPath(s.cwd, s.sessionId, home);
  let key = `${file}:none`;
  try {
    const st = statSync(file);
    key = `${file}:${st.size}:${st.mtimeMs}`;
    if (key !== cache.key) cache = { key, messages: parseThread(readFileSync(file, 'utf8'), sentMessages()) };
  } catch {
    cache = { key, messages: [] };
  }
  return { sessionId: s.sessionId, startedAt: s.startedAt || null, messages: cache.messages.slice(-limit) };
}

// ---------- the chief's screen ----------

const bare = (t) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
const RULE = /^\s*─{20,}/;
const CHOICE = /^\s*❯\s*\d+\.\s/;
const asks = (lines) => lines.some((l) => CHOICE.test(l) || /esc to cancel|enter to confirm/i.test(l));
// "✻ Cogitating… (12s · …)", the line over the box while it works.
const WORKING = /esc to interrupt|^\s*[·✢✳✶✻✽*]\s.*…\s*\(.*\d+s\b/i;

// ready: an empty input box and nothing going. draft: someone's unsent words are in it. busy: it works. dialog: it asks
// something. unknown: anything else. Marshal types only into "ready", and never answers a dialog. A question takes the place of
// the input box, so what the conversation above a box says does not count.
export function lookAt(screen) {
  const lines = String(screen || '').split('\n').filter((l) => bare(l).trim()).slice(-30);
  const plain = lines.map(bare);
  const at = plain.findLastIndex((l, i) => /^\s*❯/.test(l) && RULE.test(plain[i - 1] || ''));
  const end = at < 0 ? -1 : plain.findIndex((l, i) => i > at && RULE.test(l));
  if (end < 0 ? asks(plain) : CHOICE.test(plain[at]) || asks(plain.slice(end))) return { state: 'dialog', typed: '' };
  if (end < 0) return { state: 'unknown', typed: '' };
  if (plain.slice(at).some((l) => /esc to interrupt/i.test(l)) || plain.slice(Math.max(0, at - 6), at - 1).some((l) => WORKING.test(l))) return { state: 'busy', typed: '' };
  // The grey hint in an empty box does not count as words.
  const typed = bare(lines.slice(at, end).join('\n').replace(/\x1b\[(?:0;)?2m[\s\S]*?(?=\x1b\[(?:0|22)?m|$)/g, '')).replace(/^\s*❯/, '').trim();
  return { state: typed ? 'draft' : 'ready', typed };
}
export const screenState = (screen) => lookAt(screen).state;
export const readPane = (run = spawnSync) => run('tmux', ['capture-pane', '-e', '-p', '-t', PANE], { encoding: 'utf8' }).stdout || '';

// He has the session open in Terminal and touched it in the last minute.
const heTypes = (run, now) => String(run('tmux', ['list-clients', '-t', SESSION, '-F', '#{client_activity}'], { encoding: 'utf8' }).stdout || '')
  .split('\n').some((t) => t.trim() && now / 1000 - Number(t) < 60);
export const isOpenInTerminal = (run = spawnSync) => Boolean(String(run('tmux', ['list-clients', '-t', SESSION, '-F', '#{client_activity}'], { encoding: 'utf8' }).stdout || '').trim());

export const sentMessages = () => readJson(chiefDirs().sent, []);

// No control characters, and never a first character that Claude Code reads as a command (/), a shell (!) or a note (#).
function typable(text) {
  const t = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
  return /^[\p{L}\p{N}]/u.test(t) ? t : `Message: ${t}`;
}

// The box holds the message Marshal pasted and nothing else. The screen wraps lines and turns tabs into spaces, so spaces do not
// count, and a long paste shows as a placeholder.
function isOurs(box, typed) {
  const [b, t] = [box, typed].map((x) => x.replace(/\s+/g, ''));
  return Boolean(b) && (t.startsWith(b) || (b.slice(0, 20) === t.slice(0, 20) && b.length <= t.length + 2) || /^\[Pastedtext#\d+[^\]]*\]$/.test(b));
}

// Types the oldest waiting console message into the idle chief and sends it. Enter is pressed only once the text stands in
// the input box, so it can never confirm a question that came up in between. One that stayed in the box is sent on the next
// try. The console and the check both call this, one at a time. Returns how many went out.
export function deliver(o = {}) {
  if (!queuedMessages()) return 0;
  const { base } = ensureDirs();
  let sent = 0;
  try {
    withLock(join(base, 'typing.lock'), () => { sent = typeNext(o); }, { waitMs: 0, staleMs: 60_000, pauseMs: 1, busy: 'typing' });
  } catch (e) {
    if (e.message !== 'typing') throw e;
  }
  return sent;
}

function typeNext({ run = spawnSync, now = new Date(), wait = () => spawnSync('sleep', ['0.4']) }) {
  const dirs = chiefDirs();
  const [file] = jsonFiles(dirs.inbox);
  if (!file) return 0;
  const msg = readJson(file, null);
  if (!msg?.text) { takeFile(file); return 0; }
  const typed = typable(msg.text);
  const inBox = () => { const s = lookAt(readPane(run)); return s.state === 'draft' && isOurs(s.typed, typed); };
  const pasted = readJson(dirs.typed, null)?.file === basename(file);
  if (!(pasted && inBox())) {
    if (screenState(readPane(run)) !== 'ready' || heTypes(run, now)) return 0;
    if (run('tmux', ['load-buffer', '-b', 'marshal-message', '-'], { input: typed, encoding: 'utf8' }).status !== 0) return 0;
    writePrivate(dirs.typed, { file: basename(file) });
    run('tmux', ['paste-buffer', '-p', '-d', '-b', 'marshal-message', '-t', PANE]);
    wait();
    if (!inBox()) { wait(); if (!inBox()) return 0; }
  } else if (heTypes(run, now)) return 0;
  run('tmux', ['send-keys', '-t', PANE, 'Enter']);
  takeFile(file);
  takeFile(dirs.typed);
  writePrivate(dirs.sent, [...sentMessages(), { typed, text: msg.text }].slice(-60));
  return 1;
}

// ---------- is the chief up ----------

// listening: it is at its input box or working, so a message sent now reaches it. asks: the question it waits on.
export function chiefStatus({ run = spawnSync, now = new Date() } = {}) {
  const up = run('tmux', ['has-session', '-t', SESSION]).status === 0;
  const state = up ? screenState(readPane(run)) : 'off';
  const s = readJson(chiefDirs().session, null);
  const [oldest] = jsonFiles(chiefDirs().inbox);
  return { up, state, listening: ['ready', 'busy', 'draft'].includes(state), asks: state === 'dialog' ? pendingPermissions(now)[0]?.request_id || null : null,
    sessionId: s?.sessionId || null, startedAt: s?.startedAt || null, queued: queuedMessages(), queuedSince: oldest ? new Date(Number(basename(oldest).split('-')[0])).toISOString() : null };
}
