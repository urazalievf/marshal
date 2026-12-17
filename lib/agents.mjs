import { spawnSync } from 'node:child_process';

export function parseAgents(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  return list.map((a) => ({
    bgId: a.id || null,
    sessionId: a.sessionId,
    cwd: a.cwd,
    name: a.name || '',
    status: a.status || null,
    state: a.state || null,
    background: a.kind === 'background',
  }));
}

export function liveSessions() {
  const r = spawnSync('claude', ['agents', '--json', '--all'], { encoding: 'utf8', timeout: 30_000 });
  return parseAgents(r.stdout || '');
}

export function removeSession(bgId) {
  spawnSync('claude', ['stop', bgId], { encoding: 'utf8', timeout: 30_000 });
  spawnSync('claude', ['rm', bgId], { encoding: 'utf8', timeout: 30_000 });
}
