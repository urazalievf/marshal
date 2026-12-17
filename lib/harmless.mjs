// What the chief may run without asking, and the command lines that ask nothing more of the owner than that.
//
// The chief may run the everyday marshal commands below, gh pr view and gh issue view on their own (service.mjs gives it
// exactly these). A line that only chains those with ; && || and pipes them into a filter that reads nothing but its
// input (grep, head, sed -n, ...) can do no more than they can, so `marshal permit` answers "allow" for it at once instead of
// leaving the chief waiting on a question. On 2026-12-17 it waited three hours on `marshal life | sed -n ...; marshal status | grep`.
// Anything this reader does not fully understand is not harmless and goes to the owner as before.

import { OLD } from './legacy.mjs';

export const CHIEF_COMMANDS = ['life', 'check', 'ci', 'calendar', 'remind', 'event', 'undo', 'done', 'snooze', 'log', 'answer', 'reply', 'status', 'runs',
  'send', 'plan', 'approve', 'skip', 'park', 'activate', 'autopilot', 'ack', 'open', 'tick', 'chief', 'help', 'version'];

const first = (w) => ((w[0] === 'marshal' || (OLD.command && w[0] === OLD.command)) && CHIEF_COMMANDS.includes(w[1])) || (w[0] === 'gh' && ['pr', 'issue'].includes(w[1]) && w[2] === 'view');

// Shell words and operators, or null for anything with expansion, globbing, redirection to a file, subshells or comments.
const SILENT = ['2>&1', '2>/dev/null', '1>/dev/null', '>/dev/null'];
function lex(cmd) {
  const out = [];
  let word = null;
  const push = () => { if (word !== null) out.push({ word }); word = null; };
  const ends = (j) => j >= cmd.length || ' \t|;&'.includes(cmd[j]);
  for (let i = 0; i < cmd.length;) {
    const c = cmd[i];
    if (c === "'") {
      const j = cmd.indexOf("'", i + 1);
      if (j < 0) return null;
      word = (word ?? '') + cmd.slice(i + 1, j);
      i = j + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      for (; j < cmd.length && cmd[j] !== '"'; j++) if ('$`\\!'.includes(cmd[j])) return null;
      if (j >= cmd.length) return null;
      word = (word ?? '') + cmd.slice(i + 1, j);
      i = j + 1;
      continue;
    }
    if (c === ' ' || c === '\t') { push(); i++; continue; }
    const quiet = word === null && SILENT.find((r) => cmd.startsWith(r, i) && ends(i + r.length));
    if (quiet) { i += quiet.length; continue; }
    if (cmd.startsWith('&&', i) || cmd.startsWith('||', i)) { push(); out.push({ op: 'and' }); i += 2; continue; }
    if (c === '|') { if (cmd[i + 1] === '&') return null; push(); out.push({ op: '|' }); i++; continue; }
    if (c === ';') { push(); out.push({ op: ';' }); i++; continue; }
    if ('&<>\\$`\n\r(){}*?[]~#!'.includes(c)) return null;
    word = (word ?? '') + c;
    i++;
  }
  push();
  return out;
}

// Options a filter may take: single letters, and options that take a value (attached or as the next word).
function options(args, { letters = '', valued = {}, digits = false }) {
  const rest = [];
  const values = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-') || a === '-') { rest.push(a); continue; }
    if (digits && /^-\d+$/.test(a)) continue;
    const opt = a.slice(0, 2);
    if (valued[opt]) {
      const v = a.length > 2 ? a.slice(2) : args[++i];
      if (v === undefined || !valued[opt].test(v)) return null;
      values.push([opt, v]);
      continue;
    }
    if (!letters || !new RegExp(`^-[${letters}]+$`).test(a)) return null;
  }
  return { rest, values };
}

const NUM = /^\d+$/;
const ANY = /^[\s\S]*$/;

// sed scripts made only of addresses and p, d, q, = and s/// with g, p or i flags: nothing that writes, reads or runs.
function sedSafe(s) {
  let i = 0;
  const regex = () => {
    if (s[i] !== '/') return false;
    for (i++; i < s.length && s[i] !== '/'; i++) if (s[i] === '\\') i++;
    if (i >= s.length) return false;
    i++;
    return true;
  };
  const address = () => {
    if (s[i] === '/') return regex();
    const m = /^(\d+|\$)/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return true;
  };
  let commands = 0;
  while (i < s.length) {
    while (s[i] === ' ' || s[i] === ';') i++;
    if (i >= s.length) break;
    const a = address();
    if (a === false) return false;
    if (a && s[i] === ',' && (i++, !address())) return false;
    while (s[i] === ' ') i++;
    const c = s[i++];
    if (c === 's') {
      if (!regex()) return false;
      for (; i < s.length && s[i] !== '/'; i++) if (s[i] === '\\') i++;
      if (s[i++] !== '/') return false;
      while (i < s.length && 'gpiI'.includes(s[i])) i++;
    } else if (!c || !'pdq='.includes(c)) return false;
    if (i < s.length && !' ;'.includes(s[i])) return false;
    commands++;
  }
  return commands > 0;
}

// Filters that read only their input (no file names) and write only to the pipe.
const FILTERS = {
  grep: (a) => {
    const o = options(a, { letters: 'ivcnEFwxoqhs', valued: { '-m': NUM, '-A': NUM, '-B': NUM, '-C': NUM, '-e': ANY } });
    if (!o) return false;
    const patterns = o.values.filter(([k]) => k === '-e').length;
    return patterns ? o.rest.length === 0 : o.rest.length === 1;
  },
  head: (a) => options(a, { valued: { '-n': NUM, '-c': NUM }, digits: true })?.rest.length === 0,
  tail: (a) => options(a, { letters: 'r', valued: { '-n': NUM, '-c': NUM }, digits: true })?.rest.length === 0,
  wc: (a) => options(a, { letters: 'lwcm' })?.rest.length === 0,
  sort: (a) => options(a, { letters: 'rnufbdhM', valued: { '-k': /^[\d,.a-z]+$/, '-t': /^.$/ } })?.rest.length === 0,
  uniq: (a) => options(a, { letters: 'cdui' })?.rest.length === 0,
  cut: (a) => options(a, { letters: 's', valued: { '-d': /^.$/, '-f': /^[\d,-]+$/, '-c': /^[\d,-]+$/, '-b': /^[\d,-]+$/ } })?.rest.length === 0,
  sed: (a) => {
    const o = options(a, { letters: 'nE', valued: { '-e': ANY } });
    if (!o) return false;
    const scripts = [...o.values.map(([, v]) => v), ...o.rest];
    return (o.values.length ? o.rest.length === 0 : o.rest.length === 1) && scripts.every(sedSafe);
  },
};

export function harmless(command) {
  const tokens = lex(String(command ?? ''));
  if (!tokens?.length) return false;
  const lines = [[[]]];
  for (const t of tokens) {
    if (t.op === '|') lines.at(-1).push([]);
    else if (t.op) lines.push([[]]);
    else lines.at(-1).at(-1).push(t.word);
  }
  return lines.every((pipe) => pipe.every((words) => words.length > 0)
    && first(pipe[0]) && pipe.slice(1).every(([name, ...args]) => Boolean(FILTERS[name]?.(args))));
}
