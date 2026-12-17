import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-lock-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-lockv-'));
const S = await import('../lib/settings.mjs');
const { chiefArgv, sessionUp } = await import('../lib/service.mjs');
const { dispatchArgv, dispatch } = await import('../lib/dispatch.mjs');
const { ceoDue } = await import('../lib/plan.mjs');
const { makeDeps, createServer } = await import('../lib/server.mjs');
const L = await import('../lib/life.mjs');
const { eveningReport } = await import('../lib/report.mjs');
const after = (argv, flag) => argv[argv.indexOf(flag) + 1];

test('chief: cannot reach mail, trading or payments, and only marshal commands run without asking', () => {
  const argv = chiefArgv('id1');
  const deny = after(argv, '--disallowedTools').split(',');
  for (const s of ['Gmail', 'Robinhood', 'Stripe', 'Google_Drive', 'Google_Sheets']) assert.ok(deny.includes(`mcp__claude_ai_${s}`), s);
  assert.ok(deny.some((d) => /^Read\(.*Areas\/Identity/.test(d)));
  assert.equal(after(argv, '--permission-mode'), 'manual');
  const allow = after(argv, '--allowedTools').split(',');
  assert.ok(allow.includes('Bash(marshal status *)'));
  assert.ok(!allow.some((a) => /^Bash$|Bash\(\*\)|curl|WebFetch|Write|Edit/.test(a)));
});

test('chief: a notes area switched off is denied on the next start, and the shell line is quoted', () => {
  S.set('privacy.health', false);
  assert.match(after(chiefArgv('x'), '--disallowedTools'), /Resources\/Healthcare/);
  const calls = [];
  const run = (c, a) => { calls.push([c, ...a]); return { status: c === 'tmux' && a[0] === 'has-session' ? 1 : 0, stdout: '', stderr: '' }; };
  sessionUp({ run });
  const line = calls.find((c) => c[1] === 'new-session').at(-1);
  assert.match(line, /'[^']*Bash\(marshal status \*\)[^']*'/);
  S.set('privacy.health', true);
});

test('project agents cannot reach mail, trading, banking or payments', () => {
  const argv = dispatchArgv({ project: { id: 'x', kind: 'code' }, kind: 'build', model: 'opus', runId: 'r', prompt: 'p', resultsDir: '/r' });
  assert.match(after(argv, '--disallowedTools'), /Gmail.*Robinhood|Robinhood.*Gmail/);
  assert.equal(argv.at(-2), '--');
  assert.equal(argv.at(-1), 'p');
});

test('paused: nothing is dispatched', () => {
  S.set('general.paused', true);
  assert.throws(() => dispatch({ id: 'x', kind: 'code', path: '/' }, 'build', 'y', { runner: () => assert.fail('ran') }), /paused/);
  S.set('general.paused', false);
});

test('the planner follows its time from Settings', () => {
  const eight = new Date('2026-12-17T14:00:00Z');
  assert.equal(ceoDue(eight, null), true);
  S.set('plan.time', '09:00');
  assert.equal(ceoDue(eight, null), false);
  S.set('plan.time', '06:30');
});

test('evening report names what is due tomorrow', () => {
  const r = eveningReport({ runs: [], entries: [], projects: [], now: new Date('2026-12-18T00:05:00Z'),
    waiting: [{ key: 'life:a', text: 'Pay PowerCo, due 2026-12-18', url: null, batch: true }], due: [{ text: 'Pay PowerCo, due 2026-12-18', url: null }] });
  assert.match(r.text, /Due soon\n• Pay PowerCo/);
});

test('console: settings, agents, items and questions go through checked routes', async (t) => {
  const deps = makeDeps({ helper: async () => ({ calendar: 'allowed', reminders: 'allowed', mail: 'allowed' }) });
  const srv = createServer(deps);
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'x-marshal': '1', 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const s = await (await fetch(`${base}/api/settings`)).json();
  assert.ok(s.schema.length > 40 && s.agents.length === 7);
  assert.equal((await post('/api/settings', { key: 'display.theme', value: 'dark' })).status, 200);
  assert.equal(S.get('display.theme'), 'dark');
  const bad = await post('/api/settings', { key: 'display.theme', value: 'neon' });
  assert.equal(bad.status, 400);
  assert.equal((await fetch(`${base}/api/settings`, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await post('/api/settings/agent', { id: 'mail', change: { enabled: false } })).status, 200);
  assert.equal(S.agent('mail').enabled, false);
  L.addItems([{ id: 'i1', source: 'mail', kind: 'bill', title: 'Pay' }]);
  assert.equal((await post('/api/life/item', { id: 'i1', action: 'done' })).status, 200);
  assert.equal(L.getItem('i1').status, 'done');
  assert.equal((await post('/api/life/item', { id: 'i1', action: 'send' })).status, 400);
  const life = await (await fetch(`${base}/api/life`)).json();
  assert.ok(Array.isArray(life.items) && Array.isArray(life.questions) && !('mailSeen' in life));
  assert.equal((await post('/api/life/log', { day: '2026-12-16', score: '11111', mood: 4 })).status, 200);
  assert.equal((await post('/api/life/log', { score: '7' })).status, 400);
  assert.equal((await (await fetch(`${base}/api/life`)).json()).log[0].mood, 4);
});

test('nothing personal in the new code', () => {
  for (const f of ['settings', 'think', 'mail', 'life', 'specialists', 'deadlines', 'notes', 'helper', 'when', 'coach'])
    assert.doesNotMatch(readFileSync(new URL(`../lib/${f}.mjs`, import.meta.url), 'utf8'), /@icloud|@gmail|[A-Za-z0-9_-]{44}/i, f);
});
