import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-typed-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const C = await import('../lib/chief.mjs');
const Svc = await import('../lib/service.mjs');
const { permit } = await import('../lib/permit.mjs');
const { mergeReviewed, mergeOne } = await import('../lib/merge.mjs');
const { writeJson, readJson } = await import('../lib/store.mjs');
const { paths } = await import('../lib/paths.mjs');

const RULE = '─'.repeat(60);
const box = (line, foot = '  ⏸ manual mode on · ? for shortcuts') => ['⏺ ok', RULE, line, RULE, foot].join('\n');
const IDLE = box('❯ ');
const DIALOG = [' Bash command', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ' esc to cancel'].join('\n');

test('what the chief\'s screen says: only an empty input box and nothing going is "ready"', () => {
  assert.equal(C.screenState(IDLE), 'ready');
  assert.equal(C.screenState(box('❯ \x1b[2mTry "write a test"\x1b[0m')), 'ready');
  assert.equal(C.screenState(box('❯ half a thought')), 'draft');
  assert.equal(C.screenState(box('❯ ', '  ⏸ manual mode on · esc to interrupt')), 'busy');
  assert.equal(C.screenState(DIALOG), 'dialog');
  assert.equal(C.screenState(`${IDLE}\n${DIALOG}`), 'dialog');
  assert.equal(C.screenState('WARNING: Loading development channels\n ❯ 1. I am using this for local development\n 2. Exit'), 'dialog');
  assert.equal(C.screenState('Select login method:'), 'unknown');
  assert.equal(C.screenState(''), 'unknown');
});

// A pretend tmux: the screen changes as text is pasted.
function tmux(screen, { after, clients = '' } = {}) {
  const calls = [];
  const run = (_, args, o) => {
    calls.push([args[0], o?.input, args]);
    if (args[0] === 'capture-pane') return { status: 0, stdout: screen };
    if (args[0] === 'list-clients') return { status: 0, stdout: clients };
    if (args[0] === 'paste-buffer') screen = after ?? box(`❯ ${calls.find((c) => c[0] === 'load-buffer')[1].split('\n')[0]}`);
    return { status: 0, stdout: '' };
  };
  return { run, calls, names: () => calls.map((c) => c[0]), enters: () => calls.filter((c) => c[0] === 'send-keys' && c[2].includes('Enter')).length };
}
const queued = () => readdirSync(C.chiefDirs().inbox).length;
const clear = () => { for (const f of readdirSync(C.chiefDirs().inbox)) C.takeFile(join(C.chiefDirs().inbox, f)); };

test('a console message is typed into an idle chief and sent once', () => {
  C.dropMessage('sp: fix the login colour');
  const t = tmux(IDLE);
  assert.equal(C.deliver({ run: t.run, wait: () => {} }), 1);
  assert.equal(t.enters(), 1);
  assert.equal(queued(), 0);
  assert.equal(C.deliver({ run: t.run, wait: () => {} }), 0);
});

test('nothing is ever typed or entered while a question, a draft or work is on the screen', () => {
  C.dropMessage('hello');
  for (const s of [DIALOG, box('❯ half a thought'), box('❯ ', 'esc to interrupt'), 'Select login method:', '']) {
    const t = tmux(s);
    assert.equal(C.deliver({ run: t.run, wait: () => {} }), 0);
    assert.deepEqual(t.names().filter((n) => ['paste-buffer', 'send-keys'].includes(n)), []);
  }
  const typing = tmux(IDLE, { clients: String(Math.floor(Date.now() / 1000) - 5) });
  assert.equal(C.deliver({ run: typing.run, wait: () => {} }), 0);
  assert.equal(queued(), 1);
  clear();
});

test('Enter is not pressed when the screen changed under the text, and the message is kept', () => {
  C.dropMessage('hello there');
  const t = tmux(IDLE, { after: DIALOG });
  assert.equal(C.deliver({ run: t.run, wait: () => {} }), 0);
  assert.equal(t.enters(), 0);
  assert.equal(queued(), 1);
  clear();
});

test('a message can never become a shell or slash command', () => {
  for (const text of ['!rm -rf x', '/clear', '#note', '  !ls']) {
    C.dropMessage(text);
    const t = tmux(IDLE);
    C.deliver({ run: t.run, wait: () => {} });
    const typed = t.calls.find((c) => c[0] === 'load-buffer')[1];
    assert.match(typed, /^[A-Za-z]/);
    assert.ok(typed.includes(text.trim()));
    clear();
  }
  C.dropMessage('a\x1b[201~\x03b\r\nc');
  const t = tmux(IDLE);
  C.deliver({ run: t.run, wait: () => {} });
  assert.equal(t.calls.find((c) => c[0] === 'load-buffer')[1], 'a[201~b\nc');
  clear();
});

test('the conversation shows a console message as he wrote it, also when Claude Code wrapped a long one', () => {
  C.dropMessage('/clear the list');
  C.deliver({ run: tmux(IDLE).run, wait: () => {} });
  const line = (content) => JSON.stringify({ type: 'user', uuid: String(Math.random()), timestamp: '2026-12-17T15:00:00Z', origin: { kind: 'human' }, message: { role: 'user', content } });
  const sent = C.sentMessages();
  const t = C.parseThread([line(sent.at(-1).typed), line('\n\n<pasted_content id="3024">\nlong\ntext\n</pasted_content>'), line('from the phone')].join('\n'), sent);
  assert.deepEqual(t.map((m) => [m.via, m.text]), [['console', '/clear the list'], ['chat', 'long\ntext'], ['chat', 'from the phone']]);
});

test('the chief starts without the development channel, in a folder that exists, with short answers asked for', () => {
  const argv = Svc.chiefArgv('abc');
  assert.ok(!argv.join(' ').includes('development-channels'));
  const hook = JSON.parse(argv[argv.indexOf('--settings') + 1]).hooks.PermissionRequest[0].hooks[0];
  assert.match(hook.command, /permit$/);
  assert.match(argv[argv.indexOf('--append-system-prompt') + 1], /lines/);
  assert.doesNotMatch(argv[argv.indexOf('--allowedTools') + 1], /marshal merge/);
  const calls = [];
  Svc.sessionUp({ run: (cmd, args, o) => { calls.push([cmd, args, o]); return { status: args[0] === 'has-session' ? 1 : 0, stdout: '' }; } });
  const [, args, o] = calls.find(([c, a]) => c === 'tmux' && a[0] === 'new-session');
  assert.match(args.at(-1), /^cd \S+ && exec claude /);
  assert.ok(o.cwd && !o.cwd.includes('worktrees'));
});

test('an outdated chief restarts by itself, but not in the middle of a conversation or while he looks at it', () => {
  const old = { sessionId: 's', cwd: '/x', startedAt: '2026-12-17T10:00:00Z', config: 'old' };
  const go = (screen, { last = null, clients = '' } = {}) => {
    writeJson(C.chiefDirs().session, old);
    const names = [];
    const r = Svc.keepChief({ now: new Date('2026-12-17T18:00:00Z'), lastAt: () => last, run: (cmd, args) => { names.push(args[0]);
      return { status: args[0] === 'has-session' && names.includes('kill-session') ? 1 : 0, stdout: args[0] === 'capture-pane' ? screen : args[0] === 'list-clients' ? clients : '' }; } });
    return [r, names.includes('kill-session')];
  };
  assert.deepEqual(go(IDLE), ['restarted', true]);
  assert.deepEqual(go('Loading development channels\n ❯ 1. I am using this for local development'), ['restarted', true]);
  assert.equal(go(IDLE, { last: '2026-12-17T17:50:00Z' })[1], false);
  assert.equal(go(box('❯ ', 'esc to interrupt'))[1], false);
  assert.equal(go(DIALOG)[1], false);
  assert.equal(go(IDLE, { clients: '1' })[1], false);
});

test('a permission question reaches the console and its answer goes back; without one the terminal decides', async () => {
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'marshal merge all', description: 'Merge' } });
  const going = permit(input, { every: 5, max: 2000 });
  await new Promise((r) => setTimeout(r, 30));
  const [p] = C.pendingPermissions();
  assert.equal(p.tool_name, 'Bash');
  assert.match(p.input_preview, /marshal merge all/);
  C.answerPermission(p.request_id, 'allow');
  assert.deepEqual(JSON.parse(await going), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.equal(C.pendingPermissions().length, 0);
  assert.equal(await permit(input, { every: 5, max: 20 }), '');
  assert.equal(C.pendingPermissions().length, 0);
  assert.equal(await permit('junk', { every: 5, max: 20 }), '');
});

test('merge all: only reviewed PRs, at the reviewed commit, and one failure does not stop the rest', () => {
  const pr = (n) => `https://github.com/me/app/pull/${n}`;
  writeJson(paths().state, { openPrs: [1, 2, 3].map((n) => ({ url: pr(n), repo: 'me/app', number: n })), waiting: [1, 2].map((n) => ({ key: `merge:${pr(n)}`, text: `App #${n}`, url: pr(n) })).concat({ key: `pr:${pr(3)}`, text: 'x', url: pr(3) }) });
  writeJson(paths().pipelines, [1, 2].map((n) => ({ pr: pr(n), stage: 'waiting', reviewedSha: `sha${n}` })));
  const did = [];
  const r = mergeReviewed('all', { view: () => ({ state: 'OPEN', headRefOid: 'x' }), merge: (u, repo, sha) => { did.push([u, sha]); return u === pr(1) ? { ok: false, error: 'conflict' } : { ok: true, method: 'merge' }; } });
  assert.deepEqual(did, [[pr(1), 'sha1'], [pr(2), 'sha2']]);
  assert.deepEqual([r.merged.length, r.failed.length], [1, 1]);
  assert.deepEqual(readJson(paths().state, {}).waiting.map((w) => w.url), [pr(1), pr(3)]);
  assert.throws(() => mergeReviewed([9], {}), /no reviewed/i);
});

test('a PR red on GitHub stays out of merge all and merges only on its own, with anyway', () => {
  const pr = (n) => `https://github.com/me/app/pull/${n}`;
  writeJson(paths().state, { openPrs: [1, 2].map((n) => ({ url: pr(n), repo: 'me/app', number: n, checks: n === 1 ? 'stopped' : 'pass' })),
    waiting: [1, 2].map((n) => ({ key: `merge:${pr(n)}`, text: `App #${n}`, url: pr(n), ...(n === 1 ? { redCi: true } : {}) })) });
  writeJson(paths().pipelines, [1, 2].map((n) => ({ pr: pr(n), stage: 'waiting', reviewedSha: `sha${n}`, checks: n === 1 ? 'local' : 'pass' })));
  const did = [];
  const deps = { view: () => ({ state: 'OPEN', headRefOid: 'x' }), merge: (u) => (did.push(u), { ok: true, method: 'merge' }) };
  const all = mergeReviewed('all', deps);
  assert.deepEqual(did, [pr(2)]);
  assert.deepEqual(all.left.map((x) => x.url), [pr(1)]);
  const one = mergeReviewed([1], deps);
  assert.match(one.failed[0].error, /red on GitHub/);
  assert.deepEqual(did, [pr(2)]);
  assert.equal(mergeReviewed([1], { ...deps, anyway: true }).merged.length, 1);
  assert.deepEqual(did, [pr(2), pr(1)]);
});

test('a PR whose GitHub checks failed or were stopped is refused without anyway, even one Marshal did not review', () => {
  const url = 'https://github.com/me/app/pull/6';
  const deps = { view: () => ({ state: 'OPEN', headRefOid: 'a' }), merge: () => ({ ok: true, method: 'merge' }) };
  writeJson(paths().state, { openPrs: [{ url, repo: 'me/app', number: 6, checks: 'fail' }], waiting: [] });
  writeJson(paths().pipelines, []);
  assert.throws(() => mergeOne(url, deps), /red on GitHub/);
  assert.equal(mergeOne(url, { ...deps, anyway: true }).ok, true);
});

test('a merge that meets a conflict goes back to the agents instead of to him', () => {
  const url = 'https://github.com/me/app/pull/5';
  writeJson(paths().state, { openPrs: [{ url, repo: 'me/app', number: 5 }], waiting: [{ key: `merge:${url}`, text: 'App #5', url }] });
  writeJson(paths().pipelines, [{ pr: url, stage: 'waiting', round: 1, reviewedSha: 'a' }]);
  const r = mergeReviewed('all', { view: () => ({ state: 'OPEN', headRefOid: 'a' }), merge: () => ({ ok: false, error: 'Pull request is not mergeable: the merge commit cannot be cleanly created.' }) });
  assert.match(r.failed[0].error, /conflict/i);
  const [e] = readJson(paths().pipelines, []);
  assert.equal(e.stage, 'fix-due');
  assert.match(e.fixFindings[0], /conflict/i);
  assert.deepEqual(readJson(paths().state, {}).waiting, []);
});

test('words in the conversation that look like a question do not stop the chief\'s box from being read', () => {
  const said = (t) => ['⏺ ' + t, '  ❯ 1. Yes', RULE, '❯ ', RULE, '  ? for shortcuts'].join('\n');
  assert.equal(C.screenState(said('The issue says: press Enter to confirm, Esc to cancel')), 'ready');
  assert.equal(C.screenState(box('❯ what does Esc to cancel do?')), 'draft');
  assert.equal(C.screenState(box('❯ 1. Yes', ' Enter to confirm · Esc to cancel')), 'dialog');
  assert.equal(C.screenState(['✻ Cogitating… (12s · ↓ 1.2k tokens)', IDLE.split('\n').slice(1).join('\n')].join('\n')), 'busy');
  assert.equal(C.screenState(['✻ Cooked for 12s', IDLE.split('\n').slice(1).join('\n')].join('\n')), 'ready');
});

test('a message pasted but not sent is sent on the next try, once, and never together with his own words', () => {
  clear();
  C.dropMessage('first\tcolumn and the rest of it');
  let t = tmux(IDLE, { after: IDLE });
  assert.equal(C.deliver({ run: t.run, wait: () => {} }), 0);
  assert.equal(queued(), 1);
  const his = tmux(box('❯ first column and the rest of it plus words of his own'));
  assert.equal(C.deliver({ run: his.run, wait: () => {} }), 0);
  assert.equal(his.enters(), 0);
  t = tmux(box('❯ first    column and the rest\n  of it'));
  assert.equal(C.deliver({ run: t.run, wait: () => {} }), 1);
  assert.equal(t.enters(), 1);
  assert.ok(!t.names().includes('paste-buffer'));
  assert.equal(queued(), 0);
});

test('a draft that was there before Marshal pasted anything is never sent, even when it looks like the waiting message', () => {
  clear();
  C.dropMessage('do the thing');
  const t = tmux(box('❯ do the thing'));
  assert.equal(C.deliver({ run: t.run, wait: () => {} }), 0);
  assert.equal(t.enters(), 0);
  clear();
});

test('two processes never type at the same time', () => {
  clear();
  C.dropMessage('only once');
  const t = tmux(IDLE);
  let inner = null;
  const other = tmux(IDLE);
  assert.equal(C.deliver({ run: t.run, wait: () => { inner ??= C.deliver({ run: other.run, wait: () => {} }); } }), 1);
  assert.equal(inner, 0);
  assert.equal(other.calls.length, 0);
});

test('the oldest question is shown first', () => {
  const dir = C.ensureDirs().permissions;
  const at = (s) => new Date(Date.now() - s * 1000).toISOString();
  writeJson(join(dir, 'aaa.json'), { request_id: 'aaa', at: at(1) });
  writeJson(join(dir, 'bbb.json'), { request_id: 'bbb', at: at(60) });
  assert.deepEqual(C.pendingPermissions().map((x) => x.request_id), ['bbb', 'aaa']);
  for (const f of ['aaa', 'bbb']) C.takeFile(join(dir, `${f}.json`));
});

test('a PR that is being reviewed again cannot be merged at a commit nobody reviewed', () => {
  const url = 'https://github.com/me/app/pull/6';
  writeJson(paths().state, { openPrs: [{ url, repo: 'me/app', number: 6 }], waiting: [{ key: `merge:${url}`, text: 'App #6', url }] });
  writeJson(paths().pipelines, [{ pr: url, stage: 'reviewing', round: 2, reviewedSha: 'new' }]);
  let merges = 0;
  const r = mergeReviewed('all', { view: () => ({ state: 'OPEN', headRefOid: 'new' }), merge: () => { merges += 1; return { ok: true }; } });
  assert.equal(merges, 0);
  assert.match(r.failed[0].error, /agent/i);
});
