import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { unlinkSync, writeFileSync } from 'node:fs';
import { chiefDirs, ensureDirs, takeFile } from './chief.mjs';
import { harmless } from './harmless.mjs';

// Claude Code runs `marshal permit` (a PermissionRequest hook) when the chief is about to ask the owner something. The same
// question is on the screen and on his phone; this adds it to the console. Whoever answers first decides. No answer here
// means no decision: the question stays where it is. A line made only of what the chief may run alone (harmless.mjs)
// is allowed at once, so it never waits on him for that.

const clean = (file) => { try { unlinkSync(file); } catch { /* answered or gone */ } };

export async function permit(input, { every = 400, max = 9.5 * 60_000, parent = process.ppid } = {}) {
  let q;
  try { q = JSON.parse(input); } catch { return ''; }
  if (!q?.tool_name) return '';
  if (q.tool_name === 'Bash' && harmless(q.tool_input?.command)) {
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  }
  const dirs = ensureDirs(chiefDirs());
  const id = randomBytes(6).toString('hex');
  const file = join(dirs.permissions, `${id}.json`);
  const t = q.tool_input || {};
  writeFileSync(file, JSON.stringify({ request_id: id, tool_name: String(q.tool_name), description: String(t.description || '').slice(0, 500),
    input_preview: String(t.command || JSON.stringify(t)).slice(0, 1000), at: new Date().toISOString() }), { mode: 0o600 });
  const stop = () => { clean(file); process.exit(0); };
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'];
  for (const s of signals) process.once(s, stop);
  try {
    for (const end = Date.now() + max; Date.now() < end && process.ppid === parent;) {
      await new Promise((r) => setTimeout(r, every));
      const a = takeFile(join(dirs.answers, `${id}.json`));
      if (a && ['allow', 'deny'].includes(a.behavior)) {
        return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest',
          decision: a.behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'Denied in the console.' } } });
      }
    }
    return '';
  } finally {
    clean(file);
    for (const s of signals) process.removeListener(s, stop);
  }
}
