import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-chief-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const C = await import('../lib/chief.mjs');
const { chiefArgv } = await import('../lib/service.mjs');

const dirs = C.chiefDirs();
test('dropMessage refuses empty and oversize text and keeps the file private', () => {
  assert.throws(() => C.dropMessage('   '), /Say something/);
  assert.throws(() => C.dropMessage('x'.repeat(8001)), /too long/);
  const f = C.dropMessage('ok');
  assert.equal(statSync(f).mode & 0o777, 0o600);
  C.takeFile(f);
});

test('transcriptPath dashes the folder the way Claude Code names it', () => {
  assert.equal(C.transcriptPath('/Users/f/Projects/marshal', 'abc', '/Users/f'),
    '/Users/f/.claude/projects/-Users-f-Projects-marshal/abc.jsonl');
});

const line = (o) => JSON.stringify({ uuid: o.uuid || Math.random().toString(36).slice(2), timestamp: '2026-12-17T15:00:00Z',
  isSidechain: false, ...o });

test('parseThread: his messages from anywhere, the chief\'s replies, one line per tool, nothing else', () => {
  const text = [
    line({ type: 'user', message: { role: 'user', content: 'status?' } }),
    line({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'sp: fix the login colour' } }),
    line({ type: 'user', isMeta: true, message: { role: 'user', content: '<system-reminder>x</system-reminder>' } }),
    line({ type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>' } }),
    line({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }] } }),
    line({ type: 'assistant', message: { id: 'm1', role: 'assistant',
      content: [{ type: 'tool_use', name: 'Bash', input: { command: 'marshal send sp "fix"', description: 'Send to Shop' } }] } }),
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'started' }] } }),
    line({ type: 'assistant', message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'Sent to **Shop**.' }] } }),
    line({ type: 'assistant', message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'PR soon.' }] } }),
    line({ type: 'user', isSidechain: true, message: { role: 'user', content: 'subagent' } }),
    line({ type: 'mystery-entry', foo: 1 }),
    '{broken json',
    line({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'from the phone' }] } }),
  ].join('\n');
  const t = C.parseThread(text, [{ typed: 'sp: fix the login colour', text: 'sp: fix the login colour' }]);
  assert.deepEqual(t.map((m) => [m.role, m.via || null, m.text]), [
    ['you', 'chat', 'status?'],
    ['you', 'console', 'sp: fix the login colour'],
    ['activity', null, 'Send to Shop'],
    ['chief', null, 'Sent to **Shop**.\n\nPR soon.'],
    ['you', 'chat', 'from the phone'],
  ]);
  assert.ok(t.every((m) => m.id && m.at));
});

test('readThread reads the chief session recorded at start, and is empty without one', () => {
  assert.deepEqual(C.readThread({ home: tmpdir() }).messages, []);
  const home = mkdtempSync(join(tmpdir(), 'marshal-home-'));
  const file = C.transcriptPath('/x/marshal', 'sid1', home);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, line({ type: 'user', message: { role: 'user', content: 'hi' } }) + '\n');
  writeFileSync(dirs.session, JSON.stringify({ sessionId: 'sid1', cwd: '/x/marshal', startedAt: '2026-12-17T15:00:00Z' }));
  const r = C.readThread({ home });
  assert.equal(r.sessionId, 'sid1');
  assert.equal(r.messages[0].text, 'hi');
});

test('readThread unwraps pasted messages whose closing tag carries an id', () => {
  const home = mkdtempSync(join(tmpdir(), 'marshal-home-'));
  const file = C.transcriptPath('/x/marshal', 'sid2', home);
  mkdirSync(join(file, '..'), { recursive: true });
  const pasted = '<pasted_content id="c1de">\nMy answer: pause Studio\n</pasted_content id="c1de">';
  writeFileSync(file, line({ type: 'user', message: { role: 'user', content: pasted } }) + '\n');
  writeFileSync(dirs.session, JSON.stringify({ sessionId: 'sid2', cwd: '/x/marshal', startedAt: '2026-12-17T15:00:00Z' }));
  assert.equal(C.readThread({ home }).messages[0].text, 'My answer: pause Studio');
});

test('chiefArgv: Remote Control, the recorded session id', () => {
  const a = chiefArgv('11111111-2222-3333-4444-555555555555');
  assert.deepEqual(a.slice(0, 3), ['claude', '--remote-control', 'Marshal']);
  assert.ok(a.includes('--session-id') && a.includes('11111111-2222-3333-4444-555555555555'));
  assert.ok(existsSync(dirs.base));
  assert.ok(readFileSync);
});

test('fix I5: task notifications, compaction summaries and odd blocks are not shown as his words', () => {
  const text = [
    line({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: 'agent finished' } }),
    line({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'Summary of the conversation' } }),
    line({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: { weird: true } }] } }),
    line({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'real words' } }),
    line({ type: 'assistant', message: { id: 'z', role: 'assistant', content: [{ type: 'text', text: 42 }] } }),
    line({ type: 'assistant', message: { id: 'y', role: 'assistant', content: [{ type: 'text', text: 'still here' }] } }),
  ].join('\n');
  assert.deepEqual(C.parseThread(text).map((m) => m.text), ['real words', 'still here']);
});


test('starting the chief names the exact tmux session', async () => {
  const { sessionUp } = await import('../lib/service.mjs');
  const { OLD } = await import('../lib/legacy.mjs');
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, ...args]); return { status: cmd === 'tmux' && args[0] === 'has-session' ? 1 : 0, stdout: '', stderr: '' }; };
  assert.equal(sessionUp({ run }), 'started');
  const targets = calls.filter((c) => c[0] === 'tmux' && c.includes('-t')).map((c) => c[c.indexOf('-t') + 1]);
  assert.ok(targets.length && targets.every((t) => t.startsWith('=marshal') || t === `=${OLD.tmux}`));
});
