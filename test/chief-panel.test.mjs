// The Chief page's tools: permission modes, slash commands, attached files, steps, Stop and the queue.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, statSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-panel-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-panel-vault-'));
const C = await import('../lib/chief.mjs');
const M = await import('../lib/chief-mode.mjs');
const S = await import('../lib/chief-skills.mjs');
const F = await import('../lib/chief-files.mjs');
const Svc = await import('../lib/service.mjs');
const { createServer, makeDeps } = await import('../lib/server.mjs');
const { writeJson, readJson } = await import('../lib/store.mjs');

const RULE = '─'.repeat(60);
const box = (line, foot = '  ⏸ manual mode on · ? for shortcuts') => ['⏺ ok', RULE, line, RULE, foot].join('\n');
const DIALOG = [' Bash command', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ' esc to cancel'].join('\n');
const HELP = ['Options:', '  --permission-mode <mode>   Permission mode to use for the session', '        (choices: "acceptEdits", "auto",',
  '        "bypassPermissions", "manual",', '        "dontAsk", "plan")', '  --model <model>   Model'].join('\n');
const LINE = { manual: '⏸ manual mode on · ? for shortcuts', acceptEdits: '⏵⏵ accept edits on (shift+tab to cycle)',
  auto: '⏵⏵ auto mode on (shift+tab to cycle) · /plan to plan first', plan: '⏸ plan mode on (shift+tab to cycle)' };

// A pretend chief whose Shift+Tab walks the cycle it started with.
function chief(start, cycle, { screen = null, clients = '', up = true } = {}) {
  let mode = start;
  const keys = [];
  const run = (cmd, args) => {
    if (cmd === 'claude') return { status: 0, stdout: HELP };
    if (args[0] === 'has-session') return { status: up ? 0 : 1 };
    if (args[0] === 'capture-pane') return { status: 0, stdout: screen ?? box('❯ ', `  ${LINE[mode]}`) };
    if (args[0] === 'list-clients') return { status: 0, stdout: clients };
    if (args[0] === 'send-keys') {
      keys.push(args.at(-1));
      if (args.at(-1) === 'BTab') mode = cycle[(cycle.indexOf(mode) + 1) % cycle.length];
    }
    return { status: 0, stdout: '' };
  };
  return { run, keys, mode: () => mode };
}
const FROM_MANUAL = ['manual', 'acceptEdits', 'auto'];
const FROM_PLAN = ['plan', 'auto', 'manual', 'acceptEdits'];
const quick = { wait: () => {} };

// ---------- permission modes ----------

test('the mode comes from the line under the input box, not from the conversation above it', () => {
  assert.equal(C.modeOnScreen(box('❯ ')), 'manual');
  assert.equal(C.modeOnScreen(box('❯ ', `  ${LINE.acceptEdits}`)), 'acceptEdits');
  assert.equal(C.modeOnScreen(box('❯ ', `  ${LINE.auto}`)), 'auto');
  assert.equal(C.modeOnScreen(box('❯ ', `  ${LINE.plan}`)), 'plan');
  assert.equal(C.modeOnScreen(box('❯ ', '  ⏵⏵ bypass permissions on')), 'bypassPermissions');
  assert.equal(C.modeOnScreen(['⏺ auto mode on is what you asked about', RULE, '❯ ', RULE, '  ? for shortcuts'].join('\n')), null);
  assert.equal(C.modeOnScreen(DIALOG), null);
  assert.equal(C.chiefStatus({ run: chief('auto', FROM_MANUAL).run }).mode, 'auto');
});

test('only the modes this Claude Code has are offered, and never bypassing permissions', () => {
  assert.deepEqual(M.offered(chief('manual', FROM_MANUAL).run).map((m) => m.value), ['manual', 'acceptEdits', 'plan', 'auto']);
  assert.ok(M.MODES.every((m) => !M.NEVER.has(m.value)));
});

test('bypassPermissions and dontAsk are refused before anything is pressed or kept', () => {
  for (const mode of ['bypassPermissions', 'dontAsk']) {
    const t = chief('manual', FROM_MANUAL);
    assert.throws(() => M.setMode(mode, { run: t.run, ...quick }), (e) => e.status === 403 && /Terminal choice/.test(e.message));
    assert.deepEqual(t.keys, []);
  }
  assert.equal(M.savedMode(), 'manual');
  assert.throws(() => M.setMode('yolo', { run: chief('manual', FROM_MANUAL).run, ...quick }), /not a mode/);
});

test('a running chief switches with Shift+Tab until its mode line shows the mode, and the choice is kept', () => {
  const t = chief('manual', FROM_MANUAL);
  assert.deepEqual(M.setMode('auto', { run: t.run, ...quick }), { mode: 'auto', live: true });
  assert.deepEqual(t.keys, ['BTab', 'BTab']);
  assert.equal(M.savedMode(), 'auto');
  const u = chief('auto', FROM_MANUAL);
  assert.deepEqual(M.setMode('auto', { run: u.run, ...quick }), { mode: 'auto', live: true });
  assert.deepEqual(u.keys, []);
});

test('plan mode, out of a chief\'s cycle, needs a restart, and only happens when asked for', () => {
  writeJson(C.chiefDirs().mode, { mode: 'manual' });
  const t = chief('manual', FROM_MANUAL);
  const r = M.setMode('plan', { run: t.run, ...quick });
  assert.deepEqual([r.needsRestart, r.mode, r.live], [true, 'manual', false]);
  assert.equal(t.mode(), 'manual', 'one full round, back where it began');
  assert.equal(M.savedMode(), 'manual', 'nothing kept without the restart');
  let restarts = 0;
  const again = M.setMode('plan', { run: chief('manual', FROM_MANUAL).run, ...quick, restart: () => { restarts++; return 'restarted'; } });
  assert.deepEqual(again, { mode: 'plan', live: false, restarted: 'restarted' });
  assert.equal(restarts, 1);
  assert.equal(M.savedMode(), 'plan');
  // A chief that started in plan mode has it in its cycle.
  const p = chief('auto', FROM_PLAN);
  assert.deepEqual(M.setMode('plan', { run: p.run, ...quick }), { mode: 'plan', live: true });
});

test('a screen that does not take Shift+Tab is reported as that, not as a mode that needs a restart', () => {
  const t = chief('manual', ['manual']);
  assert.throws(() => M.setMode('acceptEdits', { run: t.run, ...quick }), (e) => e.status === 409 && /did not switch/.test(e.message));
  assert.deepEqual(t.keys, ['BTab']);
});

test('no key is pressed while the chief asks something, while he types in Terminal, or when its mode line is unreadable', () => {
  const cases = [[{ screen: DIALOG }, /Answer it first/], [{ clients: String(Math.floor(Date.now() / 1000)) }, /Terminal/],
    [{ screen: box('❯ ', '  ? for shortcuts') }, /mode line/], [{ screen: 'Select login method:' }, /cannot read/]];
  for (const [o, err] of cases) {
    const t = chief('manual', FROM_MANUAL, o);
    assert.throws(() => M.setMode('acceptEdits', { run: t.run, ...quick }), err);
    assert.deepEqual(t.keys, []);
  }
});

test('the chief starts in the mode kept, and switching it never makes a running chief look outdated', () => {
  writeJson(C.chiefDirs().session, { sessionId: 's1', cwd: '/x', startedAt: '2026-12-17T10:00:00Z', config: 'x' });
  writeJson(C.chiefDirs().mode, { mode: 'manual' });
  const argv = Svc.chiefArgv('abc');
  assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'manual');
  // Record the config the way sessionUp does, then change the mode.
  const calls = [];
  Svc.sessionUp({ run: (cmd, args) => { calls.push(args[0]); return { status: args[0] === 'has-session' ? 1 : 0, stdout: '' }; } });
  assert.equal(Svc.chiefStale(), false);
  assert.equal(M.setMode('acceptEdits', { run: chief('manual', FROM_MANUAL, { up: false }).run, ...quick }).saved, true);
  const next = Svc.chiefArgv('abc');
  assert.equal(next[next.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.equal(Svc.chiefStale(), false);
  assert.ok(!next.includes('bypassPermissions') && !next.includes('--dangerously-skip-permissions'));
  writeJson(C.chiefDirs().mode, { mode: 'bypassPermissions' });
  assert.equal(M.savedMode(), 'manual', 'a hand-edited file cannot start the chief without checks');
});

// ---------- slash commands ----------

const home = mkdtempSync(join(tmpdir(), 'marshal-panel-home-'));
const cwd = mkdtempSync(join(tmpdir(), 'marshal-panel-cwd-'));
const put = (file, text) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text); };

test('the command list reads names and one-line descriptions from frontmatter only, and skips folders that are not there', () => {
  assert.deepEqual(S.listCommands({ home: join(home, 'nobody'), cwd: join(cwd, 'nowhere') }).map((c) => c.name), ['compact']);
  put(join(home, '.claude', 'skills', 'review-copy', 'SKILL.md'), '---\nname: review-copy\ndescription: >-\n  Check the words\n  on a page\n---\n\ndescription: not this one\n');
  // A body far past the frontmatter is never read.
  put(join(home, '.claude', 'skills', 'big', 'SKILL.md'), `---\nname: big\ndescription: "Quoted, with: a colon"\n---\n${'x'.repeat(200_000)}`);
  put(join(home, '.claude', 'skills', 'hidden', 'SKILL.md'), '---\nname: hidden\nuser-invocable: false\ndescription: model only\n---\n');
  put(join(home, '.claude', 'skills', 'no-front', 'SKILL.md'), 'Just text, description: nope\n');
  put(join(home, '.claude', 'skills', 'empty-folder', 'README.md'), 'no skill here');
  put(join(home, '.claude', 'commands', 'standup.md'), '---\ndescription: Write the standup\n---\nbody');
  put(join(home, '.claude', 'commands', 'git', 'tidy.md'), 'no frontmatter');
  put(join(home, '.claude', 'commands', 'bad name!.md'), '---\ndescription: odd\n---');
  put(join(cwd, '.claude', 'skills', 'ship-it', 'SKILL.md'), '---\nname: ship-it\ndescription: Project skill\n---');
  put(join(cwd, '.claude', 'commands', 'standup.md'), '---\ndescription: The project one loses to the user one\n---');
  const list = S.listCommands({ home, cwd });
  const by = Object.fromEntries(list.map((c) => [c.name, c]));
  assert.equal(by['review-copy'].description, 'Check the words on a page');
  assert.equal(by.big.description, 'Quoted, with: a colon');
  assert.equal(by['no-front'].description, '');
  assert.equal(by.standup.description, 'Write the standup');
  assert.equal(by['git:tidy'].description, '');
  assert.equal(by['ship-it'].group, 'This project');
  assert.ok(!by.hidden && !by['empty-folder'] && !by['bad name!']);
  assert.equal(list[0].name, 'compact');
  assert.ok(!list.some((c) => c.name === 'clear'));
});

test('plugin skills count only when the plugin is on, and synced ones unless switched off', () => {
  const plug = join(home, 'cache', 'tools');
  put(join(plug, 'skills', 'lint', 'SKILL.md'), '---\nname: lint\ndescription: Lint it\n---');
  put(join(plug, 'commands', 'fmt.md'), '---\ndescription: Format\n---');
  const off = join(home, 'cache', 'off');
  put(join(off, 'skills', 'nope', 'SKILL.md'), '---\nname: nope\n---');
  const other = join(home, 'cache', 'other');
  put(join(other, 'skills', 'elsewhere', 'SKILL.md'), '---\nname: elsewhere\n---');
  writeJson(join(home, '.claude', 'plugins', 'installed_plugins.json'), { version: 2, plugins: {
    'tools@market': [{ scope: 'user', installPath: plug }], 'off@market': [{ scope: 'user', installPath: off }],
    'other@market': [{ scope: 'local', projectPath: '/some/other/project', installPath: other }] } });
  writeJson(join(home, '.claude', 'settings.json'), { enabledPlugins: { 'tools@market': true, 'off@market': false, 'other@market': true, 'gone@synced': false } });
  const synced = join(home, '.claude', 'plugins', 'synced', 'bucket1');
  put(join(synced, 'kit~g2', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'kit' }));
  put(join(synced, 'kit~g2', 'skills', 'make', 'SKILL.md'), '---\nname: make\ndescription: Make it\n---');
  put(join(synced, 'kit~g2.meta.json'), '{}');
  put(join(synced, 'gone', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gone' }));
  put(join(synced, 'gone', 'skills', 'x', 'SKILL.md'), '---\nname: x\n---');
  put(join(synced, 'gone.meta.json'), '{}');
  const names = S.listCommands({ home, cwd }).map((c) => c.name);
  assert.ok(names.includes('tools:lint') && names.includes('tools:fmt') && names.includes('kit:make'));
  assert.ok(!names.some((n) => /^(off|other|gone):/.test(n)));
});

test('a message is a command only when it starts with one from the list', () => {
  const list = [{ name: 'compact' }, { name: 'tools:lint' }];
  assert.equal(S.commandOf('/compact', list), 'compact');
  assert.equal(S.commandOf('/tools:lint src please', list), 'tools:lint');
  assert.equal(S.commandOf('/clear', list), null);
  assert.equal(S.commandOf('/compactly', list), null);
  assert.equal(S.commandOf('compact', list), null);
});

// A pretend tmux that shows what was pasted in the box.
function typer() {
  let screen = box('❯ ');
  const calls = [];
  const run = (_, args, o) => {
    calls.push([args[0], o?.input, args]);
    if (args[0] === 'capture-pane') return { status: 0, stdout: screen };
    if (args[0] === 'list-clients') return { status: 0, stdout: '' };
    if (args[0] === 'paste-buffer') screen = box(`❯ ${calls.findLast((c) => c[0] === 'load-buffer')[1].split('\n')[0]}`);
    if (args[0] === 'send-keys') screen = box('❯ ');
    return { status: 0, stdout: '' };
  };
  return { run, typed: () => calls.filter((c) => c[0] === 'load-buffer').map((c) => c[1]) };
}

test('a command the console checked is typed as itself, with a space that closes the command menu; anything else keeps "Message: "', () => {
  C.dropMessage('/compact', new Date(1_800_000_000_000), { command: true });
  C.dropMessage('/tools:lint src', new Date(1_800_000_000_001), { command: true });
  C.dropMessage('/clear everything', new Date(1_800_000_000_002));
  const t = typer();
  while (C.deliver({ run: t.run, wait: () => {} }));
  assert.deepEqual(t.typed(), ['/compact ', '/tools:lint src', 'Message: /clear everything']);
  assert.throws(() => C.dropMessage('hello', new Date(), { command: true }), /not a command/);
});

// ---------- attached files ----------

test('upload names are one safe file name: no folders, no leading dot, no odd characters', () => {
  assert.equal(F.safeName('../../etc/passwd'), 'passwd');
  assert.equal(F.safeName('..\\..\\boot.ini'), 'boot.ini');
  assert.equal(F.safeName('.env'), 'env');
  assert.equal(F.safeName('..'), 'file');
  assert.equal(F.safeName(''), 'file');
  assert.equal(F.safeName('my photo (1).PNG'), 'my-photo-1.PNG');
  assert.equal(F.safeName('a\u0000b\nc.txt'), 'a-b-c.txt');
  assert.equal(F.safeName('rm -rf $(x);.sh'), 'rm-rf-x.sh');
  assert.equal(F.safeName('a+b c`d`.txt'), 'a-b-c-d.txt');
  assert.equal(F.safeName('Résumé.pdf'), 'Résumé.pdf');
  const long = F.safeName(`${'n'.repeat(300)}.jpeg`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.jpeg'));
});

test('an upload is kept under uploads/<day>, private and not executable, a taken name gets a number, and 20 MB is the limit', () => {
  const now = new Date('2026-12-17T18:00:00Z');
  const a = F.saveUpload(Buffer.from('one'), '../notes.txt', { now });
  assert.equal(a.path, join(C.chiefDirs().uploads, '2026-12-17', 'notes.txt'));
  assert.equal(statSync(a.path).mode & 0o777, 0o600);
  const b = F.saveUpload(Buffer.from('two'), 'notes.txt', { now });
  assert.equal(b.name, 'notes-2.txt');
  assert.equal(readFileSync(a.path, 'utf8'), 'one');
  assert.throws(() => F.saveUpload(Buffer.alloc(0), 'x', { now }), /empty/);
  assert.throws(() => F.saveUpload(Buffer.alloc(F.MAX_UPLOAD + 1), 'big.bin', { now }), (e) => e.status === 413);
  assert.ok(!existsSync(join(C.chiefDirs().uploads, '2026-12-17', 'big.bin')));
});

test('day folders older than 30 days go on the next upload, and nothing else in the folder', () => {
  const dir = C.chiefDirs().uploads;
  for (const d of ['2026-11-01', '2026-11-17', '2026-11-18', 'keep-me']) put(join(dir, d, 'f.txt'), 'x');
  F.saveUpload(Buffer.from('x'), 'today.txt', { now: new Date('2026-12-18T15:00:00Z') });
  assert.deepEqual(readdirSync(dir).sort(), ['2026-11-18', '2026-12-17', '2026-12-18', 'keep-me']);
});

test('a message names only files uploaded here, at most 10, as "Attached:" lines', () => {
  const now = new Date('2026-12-18T15:00:00Z');
  const files = Array.from({ length: 11 }, (_, i) => F.saveUpload(Buffer.from('x'), `f${i}.txt`, { now }).path);
  assert.throws(() => F.attachable(files), /At most 10/);
  assert.equal(F.attachable(files.slice(0, 10)).length, 10);
  const outside = join(process.env.MARSHAL_HOME, 'config.json');
  writeFileSync(outside, '{}');
  assert.throws(() => F.attachable([outside]), /not one you attached/);
  assert.throws(() => F.attachable([join(C.chiefDirs().uploads, '..', 'session.json')]), /not one you attached|gone/);
  const link = join(C.chiefDirs().uploads, '2026-12-18', 'sneaky.txt');
  symlinkSync(outside, link);
  assert.throws(() => F.attachable([link]), /not one you attached/);
  assert.throws(() => F.attachable([join(C.chiefDirs().uploads, 'nope.txt')]), /gone/);
  const [one] = F.attachable([files[0]]);
  assert.equal(F.withFiles('look at this', [one]), `look at this\n\nAttached: ${one}`);
  assert.match(F.withFiles('', [one, one]), /^Have a look at these files\.\n\nAttached: /);
});

// ---------- the conversation: steps, Stop, the queue ----------

const line = (o) => JSON.stringify({ uuid: o.uuid || Math.random().toString(36).slice(2), timestamp: '2026-12-17T15:00:00Z', isSidechain: false, ...o });

test('each tool call is a step with a short summary, a status from its result, and the edit as old and new text', () => {
  const text = [
    line({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [
      { type: 'tool_use', id: 'tu1', name: 'Edit', input: { file_path: '/repo/src/app.ts', old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc' } },
      { type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } },
      { type: 'tool_use', id: 'tu3', name: 'Grep', input: { pattern: 'TODO', path: '/repo' } }] } }),
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' },
      { type: 'tool_result', tool_use_id: 'tu2', is_error: true, content: [{ type: 'text', text: '1 failing' }] }] } }),
  ].join('\n');
  const details = new Map();
  const steps = C.parseThread(text, [], details);
  assert.deepEqual(steps.map((s) => [s.tool.name, s.tool.summary, s.tool.status]), [
    ['Edit', '/repo/src/app.ts', 'done'], ['Bash', 'Run the tests', 'error'], ['Grep', 'TODO in /repo', 'running']]);
  assert.deepEqual(steps[0].tool.diff, { add: 2, del: 1 });
  const edit = details.get(steps[0].id);
  assert.deepEqual(edit.edits, [{ file: '/repo/src/app.ts', old: 'a\nb\nc', new: 'a\nB\nB2\nc' }]);
  assert.doesNotMatch(edit.input, /old_string/);
  assert.deepEqual([details.get(steps[1].id).input, details.get(steps[1].id).output, details.get(steps[1].id).error], ['npm test', '1 failing', true]);
  assert.deepEqual(C.diffSize('', 'x\ny'), { add: 2, del: 0 });
});

test('the conversation read last answers what opening a step shows', () => {
  const s = { sessionId: 'sp1', cwd: '/x/repo', startedAt: '2026-12-17T15:00:00Z' };
  writeJson(C.chiefDirs().session, s);
  const file = C.transcriptPath(s.cwd, s.sessionId, home);
  put(file, line({ type: 'assistant', message: { id: 'q', role: 'assistant', content: [{ type: 'tool_use', id: 't9', name: 'Read', input: { file_path: '/x/a.md' } }] } }));
  const [step] = C.readThread({ home }).messages;
  assert.equal(C.readStep(step.id).input.includes('/x/a.md'), true);
  assert.equal(C.readStep('nope'), null);
});

test('Stop presses Escape only while the chief works', () => {
  for (const [screen, stopped] of [[box('❯ ', '  ⏸ manual mode on · esc to interrupt'), true], [box('❯ '), false], [DIALOG, false], [box('❯ draft'), false]]) {
    const keys = [];
    const run = (_, args) => {
      if (args[0] === 'send-keys') keys.push(args.at(-1));
      return { status: 0, stdout: args[0] === 'capture-pane' ? screen : '' };
    };
    assert.equal(C.stopChief({ run }).stopped, stopped);
    assert.deepEqual(keys, stopped ? ['Escape'] : []);
  }
});

test('waiting messages are listed, and one can be taken back until it is being typed', () => {
  for (const f of readdirSync(C.chiefDirs().inbox)) C.takeFile(join(C.chiefDirs().inbox, f));
  C.dropMessage('first', new Date(1_800_000_001_000));
  C.dropMessage('second', new Date(1_800_000_002_000));
  const [a, b] = C.queuedList();
  assert.deepEqual([a.text, b.text], ['first', 'second']);
  writeJson(C.chiefDirs().typed, { file: `${a.id}.json` });
  assert.throws(() => C.unqueue(a.id), /being typed/);
  assert.deepEqual(C.unqueue(b.id), { ok: true });
  assert.throws(() => C.unqueue(b.id), /sent already/);
  assert.throws(() => C.unqueue('../config'), /No such/);
  assert.deepEqual(C.queuedList().map((q) => q.text), ['first']);
});

// ---------- over HTTP ----------

const calls = [];
let server;
let port;
before(async () => {
  const real = makeDeps();
  server = createServer({
    page: () => '', chiefMode: real.chiefMode,
    chiefUpload: (body, name) => (calls.push(['upload', body.toString('utf8'), name]), { path: `/x/${name}`, name, size: body.length }),
    chiefStop: () => (calls.push(['stop']), { stopped: true }), chiefUnqueue: (id) => (calls.push(['unqueue', id]), { ok: true }),
    chiefCommands: () => ({ list: [{ name: 'compact' }] }), chiefStep: (id) => ({ id }),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => server.close());

const req = (method, path, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
    let text = '';
    res.on('data', (c) => (text += c));
    res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(text) }));
  });
  r.on('error', reject);
  if (body) r.write(body);
  r.end();
});

test('the mode endpoint refuses bypassPermissions, and it is the owner\'s route', { timeout: 20_000 }, async () => {
  const r = await req('POST', '/api/chief/mode', { body: JSON.stringify({ mode: 'bypassPermissions' }), headers: { 'x-marshal': '1', 'content-type': 'application/json' } });
  assert.equal(r.status, 403);
  assert.match(r.json().error, /Terminal choice/);
  assert.equal(M.savedMode() === 'bypassPermissions', false);
  const peer = createServer({ page: () => '', peerOf: () => 'remote', sessionPerson: () => ({ name: 'Kid', role: 'member', areas: { home: 'act' } }),
    chiefMode: () => { throw new Error('reached'); }, chiefUpload: () => { throw new Error('reached'); } });
  await new Promise((r2) => peer.listen(0, '127.0.0.1', r2));
  const p = peer.address().port;
  const ask = (path, body, headers) => new Promise((resolve) => {
    const q = http.request({ host: '127.0.0.1', port: p, method: 'POST', path, headers: { host: `192.168.1.5:${p}`, 'x-marshal': '1', origin: `http://192.168.1.5:${p}`, ...headers } },
      (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    q.end(body);
  });
  assert.equal(await ask('/api/chief/mode', JSON.stringify({ mode: 'acceptEdits' }), { 'content-type': 'application/json' }), 403);
  assert.equal(await ask('/api/chief/upload', 'hello', { 'x-file-name': 'a.txt' }), 403);
  peer.close();
});

test('a file comes as it is with its name in a header, needs the X-Marshal header, and over 20 MB is refused unread', { timeout: 20_000 }, async () => {
  calls.length = 0;
  const ok = await req('POST', '/api/chief/upload', { body: 'hello', headers: { 'x-marshal': '1', 'x-file-name': encodeURIComponent('my notes.txt'), 'content-type': 'application/octet-stream' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls, [['upload', 'hello', 'my notes.txt']]);
  assert.equal((await req('POST', '/api/chief/upload', { body: 'hello', headers: { 'x-file-name': 'a.txt' } })).status, 403);
  const huge = Buffer.alloc(F.MAX_UPLOAD + 1);
  const big = await req('POST', '/api/chief/upload', { body: huge, headers: { 'x-marshal': '1', 'x-file-name': 'big.bin', 'content-length': String(huge.length) } });
  assert.equal(big.status, 413);
  const streamed = await req('POST', '/api/chief/upload', { body: huge, headers: { 'x-marshal': '1', 'x-file-name': 'big.bin' } });
  assert.equal(streamed.status, 413);
  assert.equal(big.status, 413);
  assert.equal(calls.length, 1);
  assert.equal((await req('POST', '/api/chief/stop', { body: '{}', headers: { 'x-marshal': '1', 'content-type': 'application/json' } })).json().stopped, true);
  assert.deepEqual((await req('GET', '/api/chief/commands')).json(), { list: [{ name: 'compact' }] });
  assert.deepEqual((await req('GET', '/api/chief/step?id=abc')).json(), { id: 'abc' });
});
