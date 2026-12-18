import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-conn-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-connv-'));
const { parseMcpList, checkConnections, failing } = await import('../lib/connections.mjs');

const MCP = `Checking MCP server health…

claude.ai Google Sheets: https://sheets.example/mcp - ✔ Connected
claude.ai Copilot Money: https://copilot.example/mcp - ✗ Failed to connect
plugin:design:slack: https://slack.example/mcp (HTTP) - ! Needs authentication
plugin:design:gmail:  (HTTP) - - Not configured
context7: npx -y @upstash/context7-mcp --api-key FAKE-KEY-0000 - - Not checked (folder not trusted)
`;

test('the connector list keeps only names and states, never addresses or keys', () => {
  const list = parseMcpList(MCP);
  assert.deepEqual(list, [
    { name: 'claude.ai Google Sheets', state: 'connected' },
    { name: 'claude.ai Copilot Money', state: 'failed' },
    { name: 'plugin:design:slack', state: 'sign-in' },
    { name: 'plugin:design:gmail', state: 'off' },
    { name: 'context7', state: 'off' },
  ]);
  assert.doesNotMatch(JSON.stringify(list), /FAKE-KEY|https|example/);
});

// A Mac where everything answers: each command and the helper say yes.
function mac(o = {}) {
  const ran = [];
  const answers = {
    'node --version': 'v22.12.0',
    'claude --version': '2.1.0 (Claude Code)',
    'claude auth status': JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', email: 'someone@example.com', orgName: 'Their Org' }),
    'claude mcp list': MCP.replace('✗ Failed to connect', '✔ Connected'),
    'gh auth status': 'Logged in to github.com',
    'tmux -V': 'tmux 3.5',
    'launchctl print': 'state = running',
    'tailscale status': JSON.stringify({ BackendState: 'Running' }),
    ...o.answers,
  };
  const fails = new Set(o.fails || []);
  const run = (cmd, args = []) => {
    const key = [cmd, ...args].join(' ');
    ran.push(key);
    const hit = Object.keys(answers).find((k) => key.startsWith(k));
    if (!hit || fails.has(hit)) return { status: 1, stdout: '', stderr: 'no', error: hit ? undefined : new Error('ENOENT') };
    return { status: 0, stdout: answers[hit], stderr: '' };
  };
  const helper = async (cmd) => {
    if (cmd !== 'status') throw new Error(cmd);
    return { calendar: 'allowed', reminders: 'allowed', mail: 'allowed', ...o.access };
  };
  return { run, helper, ran, helperReady: () => o.helper !== false, telegram: () => (o.telegram === false ? null : { token: 't', chatId: 1 }),
    desktop: () => (o.desktop === false ? {} : { mcpServers: { marshal: { command: 'node' } } }), fetchOk: async () => o.ollama !== false,
    // Provider keys: o.keys maps a provider to the models its key lists, or to the error the provider answers with.
    hasKey: (id) => Object.hasOwn(o.keys || {}, id), plans: () => o.plans || [],
    models: async (id) => { const k = o.keys[id]; if (k instanceof Error) throw k; return k; } };
}

const byId = (list) => Object.fromEntries(list.map((c) => [c.id, c]));

test('a Mac where everything is connected has nothing failing, and the report holds no account details', async () => {
  const list = await checkConnections({ ...mac(), cfg: { coach: { sheetId: 'x' }, money: { source: 'copilot' }, local: { enabled: true, model: 'm' } } });
  assert.deepEqual(failing(list), []);
  const c = byId(list);
  assert.equal(c['claude-login'].ok, true);
  assert.match(c['claude-login'].detail, /claude\.ai/);
  assert.equal(c['apple-calendar'].ok, true);
  assert.equal(c['connector:claude.ai Google Sheets'].ok, true);
  assert.equal(c['personal-finance'].ok, true);
  assert.doesNotMatch(JSON.stringify(list), /someone@example\.com|Their Org|FAKE-KEY/);
});

test('what is broken says the one step that fixes it', async () => {
  const m = mac({ answers: { 'claude auth status': JSON.stringify({ loggedIn: false }) }, fails: ['gh auth status', 'launchctl print'],
    access: { reminders: 'denied', mail: 'mail-closed' }, desktop: false });
  const list = await checkConnections({ ...m, cfg: { money: { source: 'claude' } } });
  const c = byId(list);
  assert.equal(c['claude-login'].ok, false);
  assert.match(c['claude-login'].fix, /claude auth login/);
  assert.match(c.gh.fix, /gh auth login/);
  assert.match(c.jobs.fix, /marshal install/);
  assert.equal(c['apple-reminders'].ok, false);
  assert.match(c['apple-reminders'].fix, /Privacy & Security/);
  assert.match(c['apple-mail'].fix, /Open Mail/);
  assert.equal(c['personal-finance'].ok, false);
  assert.match(c['personal-finance'].fix, /marshal money connect/);
  assert.deepEqual(failing(list).map((x) => x.id).sort(), ['apple-mail', 'apple-reminders', 'claude-login', 'gh', 'jobs', 'personal-finance']);
});

test('pieces that are not set up are shown as optional, not as failures', async () => {
  const m = mac({ fails: ['tailscale status'], telegram: false, ollama: false, helper: false, desktop: false });
  const list = await checkConnections({ ...m, cfg: {} });
  const c = byId(list);
  for (const id of ['telegram', 'tailscale', 'personal-finance']) assert.equal(c[id].ok, null, id);
  assert.equal(c['apple-helper'].ok, null);
  assert.equal(c['apple-calendar'], undefined);
  assert.equal(c.ollama, undefined);
  assert.deepEqual(failing(list), []);
  // A connector Marshal is set to use, and that fails, does count.
  const m2 = mac({ answers: { 'claude mcp list': MCP } });
  const c2 = byId(await checkConnections({ ...m2, cfg: { money: { source: 'copilot' } } }));
  assert.equal(c2['connector:claude.ai Copilot Money'].ok, false);
  assert.match(c2['connector:claude.ai Copilot Money'].fix, /claude\.ai/);
});

test('a missing notes folder is reported with where it should be', async () => {
  const saved = process.env.MARSHAL_VAULT;
  process.env.MARSHAL_VAULT = join(process.env.MARSHAL_HOME, 'no-such-folder');
  try {
    const c = byId(await checkConnections({ ...mac(), cfg: {} }));
    assert.equal(c.vault.ok, false);
    assert.match(c.vault.fix, /no-such-folder/);
    mkdirSync(process.env.MARSHAL_VAULT);
    assert.equal(byId(await checkConnections({ ...mac(), cfg: {} })).vault.ok, true);
  } finally { process.env.MARSHAL_VAULT = saved; }
});

test('marshal money connect adds only its own entry to the Claude app, backs the file up once, and never overwrites a broken file', async () => {
  const { connectClaudeApp } = await import('../lib/connections.mjs');
  const { readFileSync, writeFileSync, existsSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'marshal-desk-'));
  const file = join(dir, 'claude_desktop_config.json');
  writeFileSync(file, JSON.stringify({ mcpServers: { notes: { command: 'x' } }, preferences: { a: 1 } }));
  const r = connectClaudeApp({ file, node: '/usr/local/bin/node', script: '/opt/marshal/bin/marshal.mjs' });
  assert.equal(r.changed, true);
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(cfg.mcpServers.marshal, { command: '/usr/local/bin/node', args: ['/opt/marshal/bin/marshal.mjs', 'mcp'] });
  assert.deepEqual(cfg.mcpServers.notes, { command: 'x' });
  assert.deepEqual(cfg.preferences, { a: 1 });
  assert.deepEqual(JSON.parse(readFileSync(r.backup, 'utf8')).mcpServers, { notes: { command: 'x' } });
  assert.equal(connectClaudeApp({ file, node: '/usr/local/bin/node', script: '/opt/marshal/bin/marshal.mjs' }).changed, false);
  // The backup keeps the file as it was before Marshal first touched it.
  assert.equal(JSON.parse(readFileSync(r.backup, 'utf8')).mcpServers.marshal, undefined);
  writeFileSync(file, '{ broken');
  assert.throws(() => connectClaudeApp({ file, node: 'n', script: 's' }), /cannot read/i);
  assert.equal(readFileSync(file, 'utf8'), '{ broken');
  const fresh = join(dir, 'new', 'claude_desktop_config.json');
  assert.equal(connectClaudeApp({ file: fresh, node: 'n', script: 's' }).backup, null);
  assert.ok(existsSync(fresh));
});

test('other companies\' models: no key and nothing set to it is optional; a key the provider takes says how many models', async () => {
  const m = mac({ keys: { gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'] } });
  const list = await checkConnections({ ...m, cfg: { agents: { mail: { tier: 'gemini:gemini-2.5-flash' } } } });
  const c = byId(list);
  assert.equal(c['provider:gemini'].group, 'providers');
  assert.equal(c['provider:gemini'].ok, true);
  assert.match(c['provider:gemini'].detail, /2 models.*Mail/);
  for (const id of ['xai', 'openai', 'openrouter']) {
    assert.equal(c[`provider:${id}`].ok, null, id);
    assert.match(c[`provider:${id}`].fix, new RegExp(`security add-generic-password -U -a marshal -s marshal-${id}-api -w`));
  }
  assert.deepEqual(failing(list), []);
});

test('other companies\' models: a job set to a provider without a key, or a key it refuses, fails with the step that fixes it', async () => {
  const m = mac({ keys: { xai: new Error('xAI Grok answered 401: Incorrect API key') } });
  const cfg = { agents: { planner: { tier: 'openai:gpt-5' }, career: { tier: 'openai:gpt-5', enabled: false } }, cheap: 'xai:grok-4-fast' };
  const list = await checkConnections({ ...m, cfg });
  const c = byId(list);
  assert.equal(c['provider:openai'].ok, false);
  // Only the Planner counts: Career is turned off.
  assert.match(c['provider:openai'].detail, /^No key, and Planner is set to it/);
  assert.match(c['provider:openai'].fix, /marshal-openai-api/);
  assert.equal(c['provider:xai'].ok, false);
  assert.match(c['provider:xai'].detail, /401/);
  assert.match(c['provider:xai'].fix, /console\.x\.ai.*marshal-xai-api/);
  assert.equal(c['provider:gemini'].ok, null);
  assert.deepEqual(failing(list).map((x) => x.id).sort(), ['provider:openai', 'provider:xai']);
});
