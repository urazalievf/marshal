import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = mkdtempSync(join(tmpdir(), 'marshal-cli-'));
const vault = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
// What this file imports itself reads the same test folders, never the real ones.
process.env.MARSHAL_HOME = home;
process.env.MARSHAL_VAULT = vault;
const marshal = (...args) => spawnSync('node', [join(root, 'bin', 'marshal.mjs'), ...args],
  { encoding: 'utf8', env: { ...process.env, MARSHAL_HOME: home, MARSHAL_VAULT: vault } });

test('status lists every project with its state', () => {
  const r = marshal('status');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Shop\s+active\s+autopilot/);
  assert.match(r.stdout, /Atlas\s+parked/);
});

test('send all --dry-run targets only active code projects, never Marshal itself', () => {
  const r = marshal('send', 'all', 'pro grade review', '--kind', 'review', '--dry-run');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Shop/);
  assert.match(r.stdout, /Website/);
  assert.doesNotMatch(r.stdout, /Atlas|Pocket OS|Marshal:|The Book/);
  assert.match(r.stdout, /fable/);
});

test('send to an unknown project fails with a helpful message', () => {
  const r = marshal('send', 'nope', 'x', '--dry-run');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /No project matches "nope"/);
});

test('autopilot and park flips persist', () => {
  assert.equal(marshal('autopilot', 'website', 'on').status, 0);
  assert.equal(marshal('park', 'studio').status, 0);
  const out = marshal('status').stdout;
  assert.match(out, /Website\s+active\s+autopilot/);
  assert.match(out, /Studio\s+parked/);
});

test('auth sets a tier to api and back', () => {
  assert.equal(marshal('auth', 'haiku', 'api').status, 0);
  assert.equal(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).auth.byTier.haiku, 'api');
  assert.notEqual(marshal('auth', 'haiku', 'bogus').status, 0);
});

test('plist runs the tick every 300 seconds with a PATH that finds claude and gh', async () => {
  const { plistXml } = await import('../lib/service.mjs');
  const xml = plistXml({ node: '/usr/local/bin/node', script: '/x/bin/marshal.mjs', logDir: '/L',
    path: '/opt/homebrew/bin:/usr/bin' });
  assert.match(xml, /<key>StartInterval<\/key>\s*<integer>300<\/integer>/);
  assert.match(xml, /<string>tick<\/string>/);
  assert.match(xml, /\/opt\/homebrew\/bin/);
});

test('status shows what waits on Sam from the last tick, with links', async () => {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(home, 'state.json'), JSON.stringify({ updatedAt: '2026-12-16T18:00:00Z',
    waiting: [{ key: 'pr:u', text: 'Review and merge app #1: T (checks: pass)', url: 'https://github.com/someone/shop/pull/1' }] }));
  const out = marshal('status').stdout;
  assert.match(out, /Needs you/);
  assert.match(out, /https:\/\/github\.com\/someone\/shop\/pull\/1/);
});

test('status shows the last check in the set time zone', async () => {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'state.json'), JSON.stringify({ updatedAt: '2026-12-16T19:02:00Z' }));
  const r = marshal('status');
  assert.match(r.stdout, /Last check: Dec 16, 1:02 PM CT/);
});

// ---------- today's plan ----------

const writePlan = async () => {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
  mkdirSync(join(home, 'plans'), { recursive: true });
  const task = (n, project, name, status) => ({ n, project, name, kind: 'build', title: `Task ${n}`, instruction: 'x',
    why: 'y', status });
  writeFileSync(join(home, 'plans', `${day}.json`), JSON.stringify({ day, createdAt: new Date().toISOString(),
    model: 'fable', summary: 'Launch first', weekReview: null,
    tasks: [task(1, 'shop', 'Shop', 'proposed'), task(2, 'website', 'Website', 'proposed')] }));
  return join(home, 'plans', `${day}.json`);
};

test('plan shows today\'s numbered tasks and how to approve them', async () => {
  await writePlan();
  const r = marshal('plan');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1\. Shop: Task 1/);
  assert.match(r.stdout, /"go"/);
});

test('skip marks only the named proposed tasks; approving a task that is not waiting says so', async () => {
  const file = await writePlan();
  assert.equal(marshal('skip', '2').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tasks.map((x) => x.status), ['proposed', 'skipped']);
  const r = marshal('approve', '2');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /No task 2 is waiting for approval/);
});

test('the console job keeps marshal serve running', async () => {
  const { consolePlistXml } = await import('../lib/service.mjs');
  const xml = consolePlistXml({ node: '/n', script: '/x/bin/marshal.mjs', logDir: '/L', path: '/usr/bin' });
  assert.match(xml, /<string>local\.marshal\.console<\/string>/);
  assert.match(xml, /<string>serve<\/string>/);
  assert.match(xml, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.doesNotMatch(xml, /StartInterval/);
});

test('skip without task numbers says how to use it and leaves no lock behind', async () => {
  const { existsSync } = await import('node:fs');
  await writePlan();
  const r = marshal('skip');
  assert.notEqual(r.status, 0);
  assert.equal(existsSync(join(home, 'plan.lock')), false);
});

test('install runs the jobs through the marshal link, with a PATH that finds node, claude and gh', async () => {
  const { jobOptions } = await import('../lib/service.mjs');
  const { homedir } = await import('node:os');
  const o = jobOptions();
  assert.equal(o.script, join(homedir(), '.local', 'bin', 'marshal'));
  assert.ok(o.path.split(':').includes(dirname(process.execPath)));
  assert.ok(o.path.includes('/usr/bin'));
});

test('marshal reply goes to the question that had that number, also after the list changed', () => {
  const q = (id, text) => ({ key: `run:${id}:0`, project: 'website', kind: 'decide', text, options: ['Yes', 'No'], recommend: 0, url: null });
  const runs = ['one', 'two'].map((id) => ({ id, project: 'website', kind: 'build', status: 'done', startedAt: '2026-12-17T10:00:00Z', endedAt: '2026-12-17T11:00:00Z',
    waitingOn: [{ ask: `Ask ${id}?`, kind: 'decide', options: ['Yes', 'No'], recommend: 0 }] }));
  writeFileSync(join(home, 'runs.json'), JSON.stringify(runs));
  const list = (waiting) => writeFileSync(join(home, 'state.json'), JSON.stringify({ waiting }));
  list([q('one', 'Ask one?'), q('two', 'Ask two?')]);
  const [, n] = /(\d+)\. Ask two\?/.exec(marshal('status').stdout);
  list([{ key: 'pipe:x:1', kind: 'pr', text: 'PR stopped', url: null }, q('one', 'Ask one?'), q('two', 'Ask two?')]);
  assert.match(marshal('reply', n, '1').stdout, /Ask two\?/);
  const gone = marshal('reply', n, '1');
  assert.notEqual(gone.status, 0);
  assert.match(gone.stderr, /marshal status/);
});

test('marshal money import reads a bank or app export into the ledger and says what it found', () => {
  const file = join(home, 'Chase4321_Activity20261217.CSV');
  writeFileSync(file, 'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n12/03/2026,12/04/2026,MAPLE GROCER,Groceries,Sale,-54.20,\n12/05/2026,12/05/2026,Payment Thank You-Mobile,,Payment,500.00,\n');
  const r = marshal('money', 'import', file);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'Chase export: 2 new, 0 updated, 0 already there from another source, 0 skipped, 1 account(s).');
  assert.match(marshal('money', 'import', join(home, 'nope.csv')).stderr, /Usage: marshal money import <file>/);
  assert.match(marshal('money', 'prompt').stdout, /^Sync my money to Marshal/);
});

test('marshal mcp answers on stdio with the tools it has', () => {
  const r = spawnSync('node', [join(root, 'bin', 'marshal.mjs'), 'mcp'], { encoding: 'utf8', env: { ...process.env, MARSHAL_HOME: home, MARSHAL_VAULT: vault },
    input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim()).result.tools.map((t) => t.name), ['money_sync_status', 'save_money_accounts', 'save_money_transactions', 'save_money_holdings', 'save_money_snapshot']);
});
