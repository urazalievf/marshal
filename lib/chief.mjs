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
    session: join(base, 'session.json'), sent: join(base, 'sent.json'), typed: join(base, 'typed.json'),
    uploads: join(base, 'uploads'), mode: join(base, 'mode.json') };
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

// command: the text starts with one of the chief's own slash commands (checked against its list by the caller), so it is typed
// as it is instead of behind "Message: ".
export function dropMessage(text, now = new Date(), { command = false } = {}) {
  const t = String(text ?? '').trim();
  if (!t) throw new Error('Say something first');
  if (t.length > MAX_MESSAGE) throw new Error(`That message is too long (${MAX_MESSAGE} characters at most)`);
  if (command && !COMMAND.test(t)) throw new Error('That is not a command');
  const dirs = ensureDirs();
  const file = join(dirs.inbox, `${now.getTime()}-${randomBytes(3).toString('hex')}.json`);
  writePrivate(file, { text: t, at: now.toISOString(), ...(command ? { command: true } : {}) });
  return file;
}

export const queuedMessages = () => jsonFiles(chiefDirs().inbox).length;

const QUEUED_ID = /^\d{10,16}-[0-9a-f]{6}$/;
// The messages still waiting to be typed in, oldest first.
export const queuedList = () => jsonFiles(chiefDirs().inbox).map((f) => {
  const m = readJson(f, null);
  return m?.text ? { id: basename(f, '.json'), text: String(m.text), at: m.at || null } : null;
}).filter(Boolean);

// Takes back a message that is still waiting. One already pasted into the chief's box is on its way.
export function unqueue(id) {
  const dirs = chiefDirs();
  if (!QUEUED_ID.test(String(id))) throw Object.assign(new Error('No such message'), { status: 400 });
  const file = join(dirs.inbox, `${id}.json`);
  if (!existsSync(file)) throw Object.assign(new Error('That one was sent already'), { status: 400 });
  if (readJson(dirs.typed, null)?.file === basename(file)) throw Object.assign(new Error('That one is being typed in now'), { status: 400 });
  unlinkSync(file);
  return { ok: true };
}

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

const HOME = homedir();
const short = (v) => (typeof v === 'string' ? (v.startsWith(`${HOME}/`) ? `~${v.slice(HOME.length)}` : v) : '');
const clip = (v, n) => { const t = String(v ?? ''); return t.length > n ? `${t.slice(0, n)}\n… ${t.length - n} more characters` : t; };
const s0 = (v) => (typeof v === 'string' ? v : '');

// How many lines an edit takes out and puts in, past the lines both sides share at the top and bottom.
export function diffSize(before = '', after = '') {
  const [a, b] = [String(before ?? ''), String(after ?? '')].map((t) => (t ? t.split('\n') : []));
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let end = 0;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { add: b.length - top - end, del: a.length - top - end };
}

// One line about a step: the file, the command, the search.
function stepSummary(name, input) {
  const s = (v) => (typeof v === 'string' ? v : '');
  const file = short(input.file_path || input.notebook_path);
  if (name === 'Bash') return s(input.description) || s(input.command);
  if (file) return file;
  if (name === 'Grep') return `${s(input.pattern)}${input.path ? ` in ${short(input.path)}` : ''}`;
  if (name === 'Glob') return s(input.pattern);
  if (name === 'WebFetch') return s(input.url);
  if (name === 'WebSearch') return s(input.query);
  if (name === 'Agent' || name === 'Task') return s(input.description);
  if (name === 'Skill') return s(input.skill) || s(input.command);
  if (name === 'TodoWrite' && Array.isArray(input.todos)) return `${input.todos.length} to-do${input.todos.length === 1 ? '' : 's'}`;
  return Object.values(input).find((v) => typeof v === 'string' && v.length < 200) || '';
}

const stepLabel = (name) => (name.startsWith('mcp__') ? name.split('__').slice(1).join(' ').replace(/_/g, ' ') : name);

// What opening a step shows: its input, its edits as old and new text, and what came back.
function stepDetail(name, input) {
  const file = short(input.file_path || input.notebook_path);
  const edits = name === 'Edit' ? [{ file, old: input.old_string, new: input.new_string }]
    : name === 'MultiEdit' && Array.isArray(input.edits) ? input.edits.map((e) => ({ file, old: e?.old_string, new: e?.new_string }))
      : name === 'Write' ? [{ file, old: '', new: input.content }] : [];
  const rest = Object.fromEntries(Object.entries(input).filter(([k]) => !(edits.length && ['old_string', 'new_string', 'content', 'edits'].includes(k))));
  return {
    input: clip(name === 'Bash' ? s0(input.command) : JSON.stringify(rest, null, 2), 6000),
    edits: edits.slice(0, 20).map((e) => ({ file: e.file, old: clip(e.old, 6000), new: clip(e.new, 6000) })),
    output: '', error: false,
  };
}

const resultText = (content) => (typeof content === 'string' ? content : Array.isArray(content)
  ? content.map((b) => (b?.type === 'text' ? String(b.text ?? '') : b?.type === 'image' ? '[image]' : '')).filter(Boolean).join('\n') : '');

function activity(block) {
  const name = String(block.name || 'a tool');
  const input = block.input || {};
  if (name === 'Bash') return String(input.description || input.command || 'Ran a command').slice(0, 160);
  if (['Read', 'Edit', 'Write'].includes(name) && input.file_path) return `${name} ${basename(String(input.file_path))}`;
  if (name.startsWith('mcp__')) return `Used ${name.split('__').slice(1).join(' ')}`;
  return `Used ${name}`;
}

// Claude Code's transcript format is its own and can change: anything not recognised is skipped. details, when given, collects
// what opening each step shows, by the step's id.
export function parseThread(text, sent = [], details = null) {
  const out = [];
  const ctx = { details, steps: new Map() };
  for (const raw of String(text || '').split('\n')) {
    if (!raw.trim()) continue;
    let e;
    try {
      e = JSON.parse(raw);
    } catch {
      continue;
    }
    try {
      readEntry(e, out, sent, ctx);
    } catch {
      // one odd line never blanks the thread
    }
  }
  return out.map(({ msg, useId, ...m }) => m);
}

// Only his own words count as his: typed here, in the console, or on the phone. Task
// notifications, compaction summaries and other machine-made user entries are skipped.
function readEntry(e, out, sent, ctx = { details: null, steps: new Map() }) {
  if (!e || e.isSidechain || !e.message || e.isCompactSummary) return;
  const at = e.timestamp || null;
  const id = e.uuid || `${out.length}`;
  if (e.type === 'user' && Array.isArray(e.message.content)) {
    // What a tool gave back marks its step done or failed.
    for (const b of e.message.content) {
      if (b?.type !== 'tool_result' || !b.tool_use_id) continue;
      const step = ctx.steps.get(b.tool_use_id);
      if (!step) continue;
      step.tool.status = b.is_error ? 'error' : 'done';
      const d = ctx.details?.get(step.id);
      if (d) Object.assign(d, { output: clip(resultText(b.content), 6000), error: Boolean(b.is_error) });
    }
  }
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
        const name = String(b.name || 'Tool');
        const input = b.input && typeof b.input === 'object' ? b.input : {};
        const step = { id: `${id}-${out.length}`, role: 'activity', text: activity(b), at,
          tool: { name, label: stepLabel(name), summary: clip(stepSummary(name, input), 200).split('\n')[0], status: 'running' } };
        if (['Edit', 'MultiEdit', 'Write'].includes(name)) {
          const parts = name === 'Edit' ? [[input.old_string, input.new_string]] : name === 'Write' ? [['', input.content]]
            : (Array.isArray(input.edits) ? input.edits : []).map((x) => [x?.old_string, x?.new_string]);
          step.tool.diff = parts.map(([a, c]) => diffSize(s0(a), s0(c))).reduce((x, y) => ({ add: x.add + y.add, del: x.del + y.del }), { add: 0, del: 0 });
        }
        if (b.id) ctx.steps.set(b.id, step);
        if (ctx.details) {
          ctx.details.set(step.id, stepDetail(name, input));
          // Only the recent steps can be opened; a long conversation does not keep every old one in memory.
          if (ctx.details.size > 400) ctx.details.delete(ctx.details.keys().next().value);
        }
        out.push(step);
      }
    }
  }
}

// The console asks every few seconds; the transcript is parsed again only when it changed.
let cache = { key: '', messages: [], details: new Map() };

export function readThread({ home = homedir(), limit = 200 } = {}) {
  const s = readJson(chiefDirs().session, null);
  if (!s?.sessionId || !s.cwd) return { sessionId: null, startedAt: null, messages: [] };
  const file = transcriptPath(s.cwd, s.sessionId, home);
  let key = `${file}:none`;
  try {
    const st = statSync(file);
    key = `${file}:${st.size}:${st.mtimeMs}`;
    if (key !== cache.key) {
      const details = new Map();
      cache = { key, messages: parseThread(readFileSync(file, 'utf8'), sentMessages(), details), details };
    }
  } catch {
    cache = { key, messages: [], details: new Map() };
  }
  return { sessionId: s.sessionId, startedAt: s.startedAt || null, messages: cache.messages.slice(-limit) };
}

// What opening one step shows, from the transcript read last.
export const readStep = (id) => cache.details.get(String(id)) || null;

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

// The permission mode, from the line under the chief's input box: "⏸ manual mode on", "⏵⏵ accept edits on", "⏵⏵ auto mode on",
// "⏸ plan mode on". Words in the conversation above the box do not count. null: no box, or a line Marshal does not know.
const MODE_LINES = [[/bypass permissions on/i, 'bypassPermissions'], [/accept edits on/i, 'acceptEdits'], [/auto mode on/i, 'auto'],
  [/plan mode on/i, 'plan'], [/manual mode on/i, 'manual'], [/don.?t ask (?:mode )?on/i, 'dontAsk']];
export function modeOnScreen(screen) {
  const plain = String(screen || '').split('\n').map(bare).filter((l) => l.trim()).slice(-30);
  const at = plain.findLastIndex((l, i) => /^\s*❯/.test(l) && RULE.test(plain[i - 1] || ''));
  const end = at < 0 ? -1 : plain.findIndex((l, i) => i > at && RULE.test(l));
  if (end < 0) return null;
  const foot = plain.slice(end + 1, end + 4).join('\n');
  return MODE_LINES.find(([re]) => re.test(foot))?.[1] || null;
}
export const readPane = (run = spawnSync) => run('tmux', ['capture-pane', '-e', '-p', '-t', PANE], { encoding: 'utf8' }).stdout || '';

// He has the session open in Terminal and touched it in the last minute.
export const heTypes = (run, now) => String(run('tmux', ['list-clients', '-t', SESSION, '-F', '#{client_activity}'], { encoding: 'utf8' }).stdout || '')
  .split('\n').some((t) => t.trim() && now / 1000 - Number(t) < 60);
export const isOpenInTerminal = (run = spawnSync) => Boolean(String(run('tmux', ['list-clients', '-t', SESSION, '-F', '#{client_activity}'], { encoding: 'utf8' }).stdout || '').trim());

export const sentMessages = () => readJson(chiefDirs().sent, []);

// No control characters, and never a first character that Claude Code reads as a command (/), a shell (!) or a note (#).
const clean = (text) => text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
function typable(text) {
  const t = clean(text);
  return /^[\p{L}\p{N}]/u.test(t) ? t : `Message: ${t}`;
}

// A slash command the console checked against the chief's own list. A space after the bare name closes Claude Code's command
// menu, so Enter sends the line instead of picking from the menu.
export const COMMAND = /^\/[A-Za-z0-9][\w.:-]{0,80}(?:\s|$)/;
function commandLine(text) {
  const t = clean(text);
  if (!COMMAND.test(t)) return typable(t);
  return /\s/.test(t) ? t : `${t} `;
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
  const typed = msg.command ? commandLine(msg.text) : typable(msg.text);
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

// Stops what the chief is doing, the way Escape does in Terminal. Only while it works: Escape on a question would answer it, and
// in the box it would throw away a draft.
export function stopChief({ run = spawnSync } = {}) {
  if (run('tmux', ['has-session', '-t', SESSION]).status !== 0) return { stopped: false, reason: 'The chief is not running' };
  if (screenState(readPane(run)) !== 'busy') return { stopped: false, reason: 'The chief is not working on anything' };
  run('tmux', ['send-keys', '-t', PANE, 'Escape']);
  return { stopped: true };
}

// ---------- is the chief up ----------

// listening: it is at its input box or working, so a message sent now reaches it. asks: the question it waits on.
export function chiefStatus({ run = spawnSync, now = new Date() } = {}) {
  const up = run('tmux', ['has-session', '-t', SESSION]).status === 0;
  const screen = up ? readPane(run) : '';
  const state = up ? screenState(screen) : 'off';
  const s = readJson(chiefDirs().session, null);
  const [oldest] = jsonFiles(chiefDirs().inbox);
  return { up, state, listening: ['ready', 'busy', 'draft'].includes(state), asks: state === 'dialog' ? pendingPermissions(now)[0]?.request_id || null : null,
    sessionId: s?.sessionId || null, startedAt: s?.startedAt || null, queued: queuedMessages(), queuedSince: oldest ? new Date(Number(basename(oldest).split('-')[0])).toISOString() : null,
    mode: up ? modeOnScreen(screen) : null };
}
