import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, symlinkSync, unlinkSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { paths, repoRoot, labels } from './paths.mjs';
import { readJson, writeJson } from './store.mjs';
import { mainRoot } from './update.mjs';
import { chiefDirs, isOpenInTerminal, readPane, readThread, screenState, SESSION } from './chief.mjs';
import { get } from './settings.mjs';
import { OFF_LIMITS } from './dispatch.mjs';
import { blockedPaths, openFolders } from './notes.mjs';
import { buildHelper } from './helper.mjs';
import { CHIEF_COMMANDS } from './harmless.mjs';
import { adoptOldChief, OLD } from './legacy.mjs';
import { savedMode } from './chief-mode.mjs';

export { labels };
export const LABEL = labels().tick;
export const CONSOLE_LABEL = labels().console;
const plistFile = (label = LABEL) => join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
const binLink = () => join(homedir(), '.local', 'bin', 'marshal');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function plist({ label, args, logFile, path, interval, keepAlive }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${esc(a)}</string>`).join('\n')}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${esc(path)}</string>
  </dict>
${interval ? `  <key>StartInterval</key>\n  <integer>${interval}</integer>\n` : ''}${keepAlive ? '  <key>KeepAlive</key>\n  <true/>\n' : ''}  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${esc(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${esc(logFile)}</string>
</dict>
</plist>
`;
}

export const plistXml = ({ node, script, logDir, path }) =>
  plist({ label: LABEL, args: [node, script, 'tick', '--quiet'], logFile: join(logDir, 'tick.log'), path, interval: 300 });

// The console: `marshal serve`, restarted by launchd whenever it stops.
export const consolePlistXml = ({ node, script, logDir, path }) =>
  plist({ label: CONSOLE_LABEL, args: [node, script, 'serve'], logFile: join(logDir, 'console.log'), path,
    keepAlive: true });

const which = (bin) => spawnSync('which', [bin], { encoding: 'utf8' }).stdout.trim();

// The jobs run the marshal link, so moving Marshal to another checkout is re-pointing the link (see update.mjs).
export function jobOptions() {
  const found = ['claude', 'gh', 'tmux'].map(which).filter(Boolean).map((x) => dirname(x));
  const dirs = new Set([dirname(process.execPath), ...found, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
    '/usr/sbin', '/sbin']);
  return { node: process.execPath, script: binLink(), logDir: paths().logs, path: [...dirs].join(':') };
}

export function install() {
  const p = paths();
  mkdirSync(p.logs, { recursive: true });
  mkdirSync(dirname(binLink()), { recursive: true });
  try { if (lstatSync(binLink())) unlinkSync(binLink()); } catch { /* none yet */ }
  symlinkSync(join(repoRoot, 'bin', 'marshal.mjs'), binLink());
  const opts = jobOptions();
  const uid = process.getuid();
  const load = (label, xml) => {
    mkdirSync(dirname(plistFile(label)), { recursive: true });
    writeFileSync(plistFile(label), xml);
    spawnSync('launchctl', ['bootout', `gui/${uid}/${label}`]);
    // Unloading finishes a moment after bootout returns; loading too early fails with error 5.
    let r;
    for (let i = 0; i < 10; i += 1) {
      r = spawnSync('launchctl', ['bootstrap', `gui/${uid}`, plistFile(label)], { encoding: 'utf8' });
      if (r.status === 0) break;
      spawnSync('sleep', ['0.5']);
    }
    return r;
  };
  const r = load(LABEL, plistXml(opts));
  const c = load(CONSOLE_LABEL, consolePlistXml(opts));
  // Up to 0.4.0 the console reached the chief through a channel; nothing uses it now.
  if (OLD.mcpServer) spawnSync('claude', ['mcp', 'remove', '-s', 'local', OLD.mcpServer], { cwd: mainRoot(repoRoot) });
  let helper;
  try { helper = buildHelper(); } catch (e) { helper = e.message; }
  return { plist: plistFile(), console: plistFile(CONSOLE_LABEL), link: binLink(), helper, loaded: r.status === 0 && c.status === 0,
    error: [r.stderr, c.stderr].filter(Boolean).join(' ').trim() };
}

export function uninstall() {
  for (const label of [LABEL, CONSOLE_LABEL]) spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${label}`]);
  for (const f of [plistFile(), plistFile(CONSOLE_LABEL), binLink()]) if (existsSync(f)) unlinkSync(f);
  spawnSync('tmux', ['kill-session', '-t', SESSION]);
}

// The chief: one Claude Code session in the main checkout, kept alive in tmux session "marshal", reachable from the phone
// (Remote Control) and the console (Marshal types his messages in, see chief.mjs).
// It hears about mail written by strangers, so it gets no connector that sends, pays, trades or posts, and only the marshal
// commands named here and reading run without asking. Anything else, like merging, turning auto-merge on or changing how a
// model signs in, becomes a question on his phone, in Terminal and in the console.
const CHIEF_MAY = [...CHIEF_COMMANDS.flatMap((c) => [`Bash(marshal ${c})`, `Bash(marshal ${c} *)`]), 'Bash(gh pr view *)', 'Bash(gh issue view *)'];
const BREVITY = { short: 'Answer in at most 3 short lines unless the owner asks for more. Lead with what needs them, then what is done. No preamble, no recap.',
  normal: 'Answer in at most 8 short lines unless the owner asks for more.', full: 'Answer as fully as the question needs, in plain lines.' };
export const chiefArgv = (sessionId) => ['claude', '--remote-control', 'Marshal', '--model', 'opus', '--effort', 'medium',
  '--session-id', sessionId, '--permission-mode', savedMode(), '--append-system-prompt', BREVITY[get('detail')] || BREVITY.short,
  '--settings', JSON.stringify({ hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: `'${process.execPath}' '${binLink()}' permit`, timeout: 600 }] }] } }), ...openFolders().flatMap((d) => ['--add-dir', d]),
  // No Read rule for the vault here: it would let a shell search run from its top, past the folders below.
  '--allowedTools', CHIEF_MAY.join(','),
  '--disallowedTools', [...OFF_LIMITS, ...blockedPaths().map((x) => `Read(${x})`)].join(',')];

// What the running chief was started with. A privacy switch or an update changes it, and only a restart applies it. A new
// folder in the vault does not count, and neither does the permission mode: the console switches that in the running chief,
// so it counts as the one every chief had before it could be chosen.
const chiefConfig = () => createHash('sha1').update(JSON.stringify(chiefArgv('').filter((x, i, a) => a[i - 1] !== '--add-dir' && x !== '--add-dir')
  .map((x, i, a) => (a[i - 1] === '--permission-mode' ? 'manual' : x)))).digest('hex');
export const chiefStale = () => {
  const s = readJson(chiefDirs().session, null);
  return Boolean(s) && s.config !== chiefConfig();
};

const shq = (s) => (/^[\w:=./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);

export function sessionUp({ run = spawnSync, now = new Date() } = {}) {
  if (run('tmux', ['has-session', '-t', SESSION]).status === 0) return 'running';
  if (adoptOldChief(run, SESSION.slice(1))) return 'running';
  const sessionId = randomUUID();
  const cwd = mainRoot(repoRoot);
  // tmux starts its server in the folder of whoever calls it first, and a server whose folder was deleted later starts every
  // new session nowhere. So it is called from the home folder, and the chief goes to its own folder itself.
  const r = run('tmux', ['new-session', '-d', '-s', 'marshal', `cd ${shq(cwd)} && exec ${chiefArgv(sessionId).map(shq).join(' ')}`], { encoding: 'utf8', cwd: homedir() });
  if (r.status !== 0) return `failed: ${(r.stderr || '').trim()}`;
  writeJson(chiefDirs().session, { sessionId, cwd, startedAt: now.toISOString(), config: chiefConfig() });
  return 'started';
}

const IDLE_MS = 30 * 60_000;
const lastMessageAt = () => readThread({ limit: 1 }).messages.at(-1)?.at || null;

// Keeps the chief running and up to date. One with old settings starts afresh by itself once nobody has talked to it for half
// an hour, it is idle, and the session is not open in Terminal.
export function keepChief({ run = spawnSync, now = new Date(), lastAt = lastMessageAt } = {}) {
  const was = sessionUp({ run, now });
  if (was !== 'running' || !chiefStale()) return was;
  const screen = readPane(run);
  const oldWarning = /Loading development channels/.test(screen);
  const last = lastAt();
  if ((screenState(screen) !== 'ready' && !oldWarning) || isOpenInTerminal(run) || (last && now - new Date(last) < IDLE_MS)) return was;
  return restartChief({ run, now });
}
export function restartChief({ run = spawnSync, now = new Date() } = {}) {
  run('tmux', ['kill-session', '-t', SESSION]);
  const r = sessionUp({ run, now });
  return r === 'started' ? 'restarted' : r;
}
