import { spawnSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, unlinkSync, copyFileSync, existsSync, renameSync, rmSync, readdirSync, statSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { paths, repoRoot } from './paths.mjs';
import { OLD } from './legacy.mjs';

// Talks to Marshal Helper.app (helper/main.swift). It is started through `open`, so macOS sees the app, not this script,
// as the one asking for Calendar, Reminders and Mail. Answers come back in a private file that is read once.

const SRC = join(repoRoot, 'helper');
const newApp = () => join(paths().home, 'Marshal Helper.app');
const oldApp = () => (OLD.helper ? join(paths().home, OLD.helper) : null);
// The one built before the rename answers until the next install builds Marshal Helper.app.
export const appPath = () => (!existsSync(newApp()) && oldApp() && existsSync(oldApp()) ? oldApp() : newApp());
const stampFile = () => join(paths().home, 'helper', 'built');
const source = () => createHash('sha1').update(readFileSync(join(SRC, 'main.swift'))).update(readFileSync(join(SRC, 'Info.plist'))).digest('hex');

export function helperReady() {
  try {
    return existsSync(appPath()) && readFileSync(stampFile(), 'utf8') === source();
  } catch {
    return false;
  }
}

// macOS ties its permissions to the signature, so a stable signing identity keeps them across rebuilds.
export function signingIdentity(run = spawnSync) {
  const out = run('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }).stdout || '';
  return /([0-9A-F]{40}) "Developer ID Application:/.exec(out)?.[1] || /([0-9A-F]{40}) "Apple Development:/.exec(out)?.[1] || '-';
}

export function buildHelper({ run = spawnSync } = {}) {
  if (helperReady()) return 'ready';
  const tmp = `${newApp()}.next`;
  const bin = join(tmp, 'Contents', 'MacOS');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(paths().home, 'helper'), { recursive: true, mode: 0o700 });
  copyFileSync(join(SRC, 'Info.plist'), join(tmp, 'Contents', 'Info.plist'));
  const c = run('swiftc', ['-O', '-swift-version', '5', join(SRC, 'main.swift'), '-o', join(bin, 'Marshal Helper')], { encoding: 'utf8' });
  if (c.status !== 0) throw new Error(`Could not build Marshal Helper (needs Xcode's command line tools): ${(c.stderr || '').slice(0, 800)}`);
  const s = run('codesign', ['--force', '--sign', signingIdentity(run), tmp], { encoding: 'utf8' });
  if (s.status !== 0) throw new Error(`Could not sign Marshal Helper: ${(s.stderr || '').slice(0, 300)}`);
  rmSync(newApp(), { recursive: true, force: true });
  renameSync(tmp, newApp());
  if (oldApp()) rmSync(oldApp(), { recursive: true, force: true });
  writeFileSync(stampFile(), source());
  return 'built';
}

// A crash or a forced stop can leave a question or an answer behind. They hold mail text, so they do not stay.
function sweep(dir) {
  for (const f of readdirSync(dir)) {
    if (!/^[0-9a-f]{12}\.(in|out)\.json/.test(f)) continue;
    try { if (Date.now() - statSync(join(dir, f)).mtimeMs > 15 * 60_000) unlinkSync(join(dir, f)); } catch { /* gone */ }
  }
}

export function callHelper(cmd, input = {}, { timeout = 120_000, start = spawn } = {}) {
  const dir = join(paths().home, 'helper');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  sweep(dir);
  const id = randomBytes(6).toString('hex');
  const [inFile, outFile] = [join(dir, `${id}.in.json`), join(dir, `${id}.out.json`)];
  writeFileSync(inFile, JSON.stringify(input), { mode: 0o600 });
  return new Promise((resolve, reject) => {
    const done = (err, value) => {
      for (const f of [inFile, outFile, `${outFile}.part`]) try { unlinkSync(f); } catch { /* gone */ }
      if (err) reject(err); else resolve(value);
    };
    if (!existsSync(appPath())) return done(new Error('Marshal Helper is not installed. Run: marshal install'));
    const p = start('open', ['-W', '-n', ...(cmd === 'grant' ? [] : ['-g']), appPath(), '--args', cmd, inFile, outFile], { stdio: 'ignore' });
    const t = setTimeout(() => { p.kill(); done(new Error(`Marshal Helper took too long (${cmd})`)); }, timeout);
    p.on('error', (e) => { clearTimeout(t); done(e); });
    p.on('exit', () => {
      clearTimeout(t);
      try {
        const r = JSON.parse(readFileSync(outFile, 'utf8'));
        return r.ok ? done(null, r.value) : done(new Error(r.error));
      } catch {
        return done(new Error(`Marshal Helper gave no answer (${cmd})`));
      }
    });
  });
}
