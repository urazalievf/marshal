import { spawnSync } from 'node:child_process';
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { paths, labels, readConfig } from './paths.mjs';
import { appPath, callHelper, helperReady as builtHelper } from './helper.mjs';
import { telegramTarget } from './notify.mjs';
import { OLD } from './legacy.mjs';

// What Marshal talks to, checked without a model call. Each check says what it is, whether it works (ok: true), is broken
// (false) or is optional and not set up (null), and the one step that fixes it. Nothing here keeps an address, a key, or
// an account's name or email: connector lines are read for their name and state only.

export const DESKTOP_SERVER = 'marshal';
export const desktopConfigPath = () => join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');

const STATES = [[/✗|failed/i, 'failed'], [/needs authentication/i, 'sign-in'], [/✔|✓|connected/i, 'connected']];
export function parseMcpList(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const name = /^(.*?):\s/.exec(line)?.[1];
    const i = line.lastIndexOf(' - ');
    if (!name || i < 0) continue;
    const tail = line.slice(i + 3);
    out.push({ name: name.trim(), state: STATES.find(([re]) => re.test(tail))?.[1] || 'off' });
  }
  return out;
}

export const failing = (list) => list.filter((c) => c.ok === false);

const short = (p) => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);
const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000 });
const readDesktop = () => {
  try { return JSON.parse(readFileSync(desktopConfigPath(), 'utf8')); } catch { return {}; }
};
const ollamaUp = () => fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);

// The claude.ai connectors Marshal is set to read: a failure there counts. Others are listed, and only reported.
function usedConnectors(cfg) {
  const used = new Set();
  if (cfg.coach?.sheetId) used.add('claude.ai Google Sheets');
  if ((cfg.money?.source ?? 'copilot') === 'copilot') used.add('claude.ai Copilot Money');
  for (const tools of Object.values(cfg.extraTools || {})) {
    for (const t of Array.isArray(tools) ? tools : []) {
      const m = /^mcp__claude_ai_([A-Za-z0-9_]+?)__/.exec(String(t));
      if (m) used.add(`claude.ai ${m[1].replace(/_/g, ' ')}`);
    }
  }
  return used;
}

const ACCESS = { calendar: ['Calendar', 'Calendars'], reminders: ['Reminders', 'Reminders'], mail: ['Mail', 'Automation (Mail)'] };
function appleCheck(what, state) {
  const [name, pane] = ACCESS[what];
  const base = { id: `apple-${what}`, group: 'apple', name };
  if (state === 'allowed') return { ...base, ok: true, detail: 'Allowed' };
  if (state === 'mail-closed') return { ...base, ok: false, detail: 'Mail is not open', fix: 'Open Mail, then check again' };
  const fix = state === 'not-asked'
    ? `Click "Ask for access" in Settings, or turn on Marshal Helper in System Settings > Privacy & Security > ${pane}`
    : `Turn on Marshal Helper in System Settings > Privacy & Security > ${pane}${state === 'write-only' ? ', with full access' : ''}`;
  return { ...base, ok: false, detail: state === 'write-only' ? 'Write only' : state === 'not-asked' ? 'Not asked yet' : 'Not allowed', fix };
}

export async function checkConnections({ run = sh, helper = callHelper, helperReady = () => existsSync(appPath()), helperCurrent = builtHelper, telegram = telegramTarget,
  desktop = readDesktop, fetchOk = ollamaUp, cfg = readConfig(), platform = process.platform } = {}) {
  const out = [];
  const add = (c) => out.push(c);
  const p = paths();

  // ---- the core: what every part of Marshal needs
  const major = Number(process.versions.node.split('.')[0]);
  add({ id: 'node', group: 'core', name: 'Node.js', ok: major >= 22, detail: process.version, fix: 'Install Node 22 or newer (brew install node)' });
  const cli = run('claude', ['--version']);
  const hasCli = cli.status === 0;
  add({ id: 'claude', group: 'core', name: 'Claude Code', ok: hasCli, detail: hasCli ? String(cli.stdout).trim().split(/\s/)[0] : 'Not found',
    fix: 'Install Claude Code from https://code.claude.com and open it once in Terminal' });
  let auth = null;
  if (hasCli) {
    try { auth = JSON.parse(run('claude', ['auth', 'status', '--json']).stdout || 'null'); } catch { auth = null; }
  }
  const signedIn = auth?.loggedIn === true;
  add({ id: 'claude-login', group: 'core', name: 'Claude sign-in', ok: signedIn,
    detail: signedIn ? `Signed in with ${String(auth.authMethod || 'an account').slice(0, 40)}${auth.subscriptionType ? ` (${String(auth.subscriptionType).slice(0, 20)} plan)` : ''}` : 'Not signed in',
    fix: 'Run claude auth login in Terminal and sign in with your own account' });
  const gh = run('gh', ['auth', 'status']);
  add({ id: 'gh', group: 'core', name: 'GitHub', ok: gh.status === 0, detail: gh.status === 0 ? 'Signed in' : 'Not signed in',
    fix: 'Run gh auth login (brew install gh first if it is missing)' });
  const tmux = run('tmux', ['-V']);
  add({ id: 'tmux', group: 'core', name: 'tmux (runs the chief)', ok: tmux.status === 0, detail: tmux.status === 0 ? String(tmux.stdout).trim() : 'Not found',
    fix: 'brew install tmux' });
  const uid = process.getuid?.() ?? 501;
  const L = labels(cfg);
  const loaded = [L.tick, L.console].filter((l) => run('launchctl', ['print', `gui/${uid}/${l}`]).status === 0);
  add({ id: 'jobs', group: 'core', name: 'Background jobs', ok: loaded.length === 2,
    detail: loaded.length === 2 ? 'The 5-minute check and the console are loaded' : `${loaded.length} of 2 loaded`, fix: 'Run marshal install' });
  let writable = true;
  try { accessSync(p.home, constants.W_OK); } catch { writable = false; }
  add({ id: 'data', group: 'core', name: 'Data folder', ok: writable, detail: short(p.home), fix: `Make ${short(p.home)} writable for your user` });
  add({ id: 'vault', group: 'core', name: 'Notes folder', ok: existsSync(p.vault), detail: short(p.vault),
    fix: `Create ${short(p.vault)}, or set "vault" in ${short(p.config)} to your notes folder` });

  // ---- Apple: Calendar, Reminders and Mail, through the signed helper app
  if (platform === 'darwin') {
    if (!helperReady()) {
      add({ id: 'apple-helper', group: 'apple', name: 'Marshal Helper', ok: null, detail: 'Not built',
        fix: 'Run marshal install to build it. Calendar, Reminders and Mail need it' });
    } else {
      let access = null;
      try { access = await helper('status', {}, { timeout: 15_000 }); } catch { access = null; }
      // An older build still answers; marshal install brings it up to date and keeps its permissions (same signature).
      add({ id: 'apple-helper', group: 'apple', name: 'Marshal Helper', ok: Boolean(access),
        detail: access ? (helperCurrent() ? 'Answers' : 'Answers (an older build: marshal install updates it)') : 'Does not answer',
        fix: 'Run marshal install to rebuild it' });
      if (access) for (const what of Object.keys(ACCESS)) add(appleCheck(what, access[what]));
    }
  }

  // ---- Claude's connectors (Google, money and the rest), as Claude Code sees them
  if (hasCli) {
    const list = run('claude', ['mcp', 'list']);
    if (list.status !== 0) {
      add({ id: 'connectors', group: 'claude', name: 'Claude connectors', ok: false, detail: 'Could not list them', fix: 'Run claude mcp list in Terminal to see why' });
    } else {
      const used = usedConnectors(cfg);
      for (const c of parseMcpList(list.stdout).filter((x) => x.name.startsWith('claude.ai '))) {
        const on = c.state === 'connected';
        add({ id: `connector:${c.name}`, group: 'claude', name: c.name.slice('claude.ai '.length), used: used.has(c.name),
          ok: on ? true : (used.has(c.name) && c.state !== 'off' ? false : null),
          detail: { connected: 'Connected', 'sign-in': 'Needs sign-in', failed: 'Failed to connect', off: 'Not set up' }[c.state],
          fix: 'Reconnect it at claude.ai, Settings > Connectors, then check again' });
      }
    }
  }
  const servers = desktop()?.mcpServers || {};
  const registered = Boolean(servers[DESKTOP_SERVER] || (OLD.mcpServer && servers[OLD.mcpServer]));
  const wantsClaude = cfg.money?.source === 'claude';
  add({ id: 'personal-finance', group: 'claude', name: 'Personal Finance (Claude app)', ok: registered ? true : wantsClaude ? false : null,
    detail: registered ? 'The Claude app can send Money numbers' : 'Not connected',
    fix: 'Run marshal money connect, then quit and reopen the Claude app' });

  // ---- optional
  add({ id: 'telegram', group: 'optional', name: 'Telegram pings', ok: telegram() ? true : null, detail: telegram() ? 'Set up' : 'Not set up',
    fix: 'Optional: see "Phone pings" in the README' });
  if (cfg.local?.enabled) {
    const up = await fetchOk();
    add({ id: 'ollama', group: 'optional', name: 'Local model (Ollama)', ok: up, detail: up ? 'Running' : 'Not answering',
      fix: 'Start Ollama (ollama serve), or turn the local model off: marshal local off' });
  }
  const ts = run('tailscale', ['status', '--json']);
  let tsUp = false;
  try { tsUp = ts.status === 0 && JSON.parse(ts.stdout).BackendState === 'Running'; } catch { tsUp = false; }
  add({ id: 'tailscale', group: 'optional', name: 'Tailscale (console from your phone)', ok: tsUp ? true : null,
    detail: tsUp ? 'Running' : 'Not running', fix: 'Optional: install Tailscale to open the console from your phone' });
  return out;
}

// `marshal money connect`: registers `marshal mcp` with the Claude app on this Mac, so a chat there that reads Personal Finance can
// hand Marshal the numbers. Only Marshal's own entry is added or updated. The app's file is copied to <file>.marshal-backup the first
// time, and a file that cannot be read is left alone.
export function connectClaudeApp({ file = desktopConfigPath(), node = process.execPath, script }) {
  const had = existsSync(file);
  let cfg = {};
  if (had) {
    try { cfg = JSON.parse(readFileSync(file, 'utf8')) || {}; } catch {
      throw new Error(`Marshal cannot read ${short(file)}, so it changed nothing. Fix or move that file, then run this again`);
    }
  }
  const backup = had ? `${file}.marshal-backup` : null;
  if (backup && !existsSync(backup)) copyFileSync(file, backup);
  const entry = { command: node, args: [script, 'mcp'] };
  const old = OLD.mcpServer && cfg.mcpServers?.[OLD.mcpServer];
  const changed = Boolean(old) || JSON.stringify(cfg.mcpServers?.[DESKTOP_SERVER]) !== JSON.stringify(entry);
  if (changed) {
    const { [OLD.mcpServer]: _gone, ...rest } = cfg.mcpServers || {};
    cfg.mcpServers = { ...(old ? rest : cfg.mcpServers || {}), [DESKTOP_SERVER]: entry };
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`);
  }
  return { file, backup, changed };
}
