import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readJson, writeJson, withLock } from './store.mjs';
import { chiefDirs, ensureDirs, readPane, lookAt, modeOnScreen, heTypes, PANE, SESSION } from './chief.mjs';

// The chief's permission mode: how much it does before it asks. The console switches the running chief the way Shift+Tab does
// in Terminal, reads the line under its input box to see where it landed, and keeps the choice so a restart starts there.
// Bypassing every permission check is never offered here: Marshal can be opened from a phone, so that stays a Terminal choice.

export const MODES = [
  { value: 'manual', label: 'Ask before edits', help: 'The chief asks before it changes a file or runs anything not on its list.' },
  { value: 'acceptEdits', label: 'Edit automatically', help: 'File edits go ahead without asking. Commands still ask.' },
  { value: 'plan', label: 'Plan mode', help: 'The chief reads and plans, and changes nothing until you approve the plan.' },
  { value: 'auto', label: 'Auto', help: 'Claude Code\'s safety check lets routine steps run and stops risky ones to ask.' },
];
export const NEVER = new Set(['bypassPermissions', 'dontAsk']);
const DEFAULT = 'manual';
const MAX_PRESSES = 6;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// The modes this Claude Code has, from its own help. Read once; without an answer, the three every version has, and its help
// is asked again ten minutes later rather than on every look at the page.
let known = null;
export function installedModes(run = spawnSync, now = Date.now()) {
  if (known && (known.sure || now - known.at < 10 * 60_000)) return known.list;
  const help = String(run('claude', ['--help'], { encoding: 'utf8', timeout: 15_000 }).stdout || '');
  // The choices wrap onto the lines after the option, up to the closing bracket.
  const from = help.indexOf('--permission-mode');
  const part = from < 0 ? '' : help.slice(from, help.indexOf(')', from) + 1 || from + 400);
  const choices = [...part.matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1]);
  known = { list: choices.length ? choices : ['manual', 'acceptEdits', 'plan'], sure: choices.length > 0, at: now };
  return known.list;
}
export const offered = (run = spawnSync) => {
  const have = installedModes(run);
  return MODES.filter((m) => have.includes(m.value));
};

export function savedMode() {
  const m = readJson(chiefDirs().mode, null)?.mode;
  return MODES.some((x) => x.value === m) ? m : DEFAULT;
}
const save = (mode, now = new Date()) => writeJson(ensureDirs().mode, { mode, at: now.toISOString() });

// Switches the chief to the mode asked for. Running: Shift+Tab until the line under the box shows it, never while it asks a
// question (Shift+Tab there can mean "allow all edits"), never while he types in Terminal, and stopping if a question comes up.
// A mode the running chief cannot reach this way (plan mode, when it started in another one) needs a restart, which starts a
// new conversation: that happens only when the console asked for it (restart: a function that restarts the chief).
// Not running: the choice is kept, and the chief starts in it.
export function setMode(target, { run = spawnSync, wait = () => spawnSync('sleep', ['0.35']), now = new Date(), restart = null } = {}) {
  const mode = String(target || '');
  if (NEVER.has(mode)) throw fail('Bypassing permissions stays a Terminal choice. Marshal can be opened from your phone, so it never turns every check off.', 403);
  if (!offered(run).some((m) => m.value === mode)) throw fail('That is not a mode this Claude Code has');
  if (run('tmux', ['has-session', '-t', SESSION]).status !== 0) {
    save(mode, now);
    return { mode, live: false, saved: true };
  }
  const { base } = ensureDirs();
  return withLock(join(base, 'typing.lock'), () => {
    const screen = readPane(run);
    const state = lookAt(screen).state;
    if (state === 'dialog') throw fail('The chief is asking you something. Answer it first, then switch.', 409);
    if (!['ready', 'busy', 'draft'].includes(state)) throw fail('Marshal cannot read the chief\'s screen right now. Try again in a moment.', 409);
    if (heTypes(run, now)) throw fail('You are in the chief\'s Terminal. Switch there with Shift+Tab.', 409);
    const start = modeOnScreen(screen);
    if (!start) throw fail('Marshal cannot see the chief\'s mode line. Try again in a moment.', 409);
    let cur = start;
    for (let i = 0; cur !== mode && i < MAX_PRESSES; i++) {
      run('tmux', ['send-keys', '-t', PANE, 'BTab']);
      wait();
      let s = readPane(run);
      if (lookAt(s).state === 'dialog') throw fail('A question came up on the chief\'s screen, so Marshal stopped. Answer it, then switch.', 409);
      if (!modeOnScreen(s)) { wait(); s = readPane(run); }
      cur = modeOnScreen(s) || cur;
      // No change after the first press: the screen did not take the key, which says nothing about the mode.
      if (i === 0 && cur === start) throw fail('The chief did not switch. Try again in a moment, or press Shift+Tab in its Terminal.', 409);
      // Round once and back where it began: the mode is not in this chief's cycle.
      if (cur === start) break;
    }
    if (cur === mode) {
      save(mode, now);
      return { mode, live: true };
    }
    if (!restart) return { mode: cur, live: false, needsRestart: true, wanted: mode };
    save(mode, now);
    return { mode, live: false, restarted: restart() };
  }, { waitMs: 3000, staleMs: 60_000, pauseMs: 50, busy: 'The chief is taking a message right now. Try again in a moment.' });
}

// What the console shows: the mode on the chief's screen (its own Shift+Tab counts), the one it starts in, and the choices.
export const modeInfo = (status) => ({ current: status?.mode || null, saved: savedMode(), offered: offered() });
