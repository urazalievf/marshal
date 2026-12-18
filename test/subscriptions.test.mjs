import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every folder made here goes when the tests are done.
const made = [];
const tmp = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
process.env.MARSHAL_HOME = tmp('marshal-subs-');
process.env.MARSHAL_VAULT = tmp('marshal-vault-');
// A key in the environment must never reach a subscription's tool: it would be used instead of the plan.
process.env.OPENAI_API_KEY = 'sk-env-SECRET-1234567890abcdef';
process.env.GEMINI_API_KEY = 'AIzaENVSECRET1234567890';
const P = await import('../lib/providers.mjs');
const CLI = await import('../lib/provider-cli.mjs');
const S = await import('../lib/settings.mjs');
const T = await import('../lib/think.mjs');
const { checkConnections } = await import('../lib/connections.mjs');

const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };

// Fake codex and gemini: each logs what it was given (arguments, folder, stdin, the files it was pointed at, the keys it
// could see) and answers the way the `mode` file next to it says.
const FAKE = String.raw`#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const here = __dirname;
const tool = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const read = (f, d = '') => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return d; } };
const mode = read(path.join(here, 'mode'), 'ok');
const after = (flag) => args[args.indexOf(flag) + 1];
const log = (x) => fs.appendFileSync(path.join(here, 'log.jsonl'), JSON.stringify({ tool, args, ...x }) + '\n');
if (tool === 'codex' && args[0] === 'login') {
  const how = read(path.join(here, 'login'), 'none');
  if (how === 'chatgpt') { console.log('Logged in using ChatGPT'); process.exit(0); }
  if (how === 'apikey') { console.log('Logged in using an API key - sk-proj-***abcd'); process.exit(0); }
  console.error('Not logged in'); process.exit(1);
}
if (tool === 'codex' && args[0] === 'debug') {
  console.log(JSON.stringify({ models: [{ slug: 'gpt-6-sol', visibility: 'list' }, { slug: 'codex-auto-review', visibility: 'hide' }, { slug: 'gpt-5.5', visibility: 'list' }] }));
  process.exit(0);
}
if (tool === 'gemini' && args[0] === 'models') {
  console.log(JSON.stringify([{ id: 'auto' }, { id: 'gemini-2.5-pro' }, { id: 'gemini-3.5-flash' }]));
  process.exit(0);
}
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  const env = { OPENAI_API_KEY: process.env.OPENAI_API_KEY ?? null, GEMINI_API_KEY: process.env.GEMINI_API_KEY ?? null };
  log({ cwd: process.cwd(), cwdFiles: fs.readdirSync(process.cwd()), input, env,
    schemaFile: args.includes('--output-schema') ? read(after('--output-schema')) : null,
    policy: args.includes('--admin-policy') ? read(after('--admin-policy')) : null,
    system: process.env.GEMINI_SYSTEM_MD ? read(process.env.GEMINI_SYSTEM_MD) : null });
  if (tool === 'codex') {
    if (mode === 'limit') {
      console.log(JSON.stringify({ type: 'error', message: "You've hit your usage limit. Try again in 3 hours." }));
      console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'usage limit reached' } }));
      process.exit(1);
    }
    if (mode === 'signin') { console.error('Error: Not logged in. Run codex login.'); process.exit(1); }
    if (mode === 'leak') { console.error('refresh failed for token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc and ya29.SECRETTOKEN'); process.exit(1); }
    fs.writeFileSync(after('-o'), '{"a":"from codex"}');
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 't' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { id: 'i', type: 'agent_message', text: '{"a":"from codex"}' } }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 50, output_tokens: 7 } }));
    process.exit(0);
  }
  if (mode === 'limit') {
    console.log(JSON.stringify({ session_id: 's', error: { type: 'Error', message: "Quota exceeded for quota metric 'Gemini requests per day'", code: 429 } }));
    process.exit(1);
  }
  if (mode === 'signin') { console.log(JSON.stringify({ session_id: 's', error: { type: 'Error', message: 'Invalid auth method selected.', code: 41 } })); process.exit(1); }
  const fence = String.fromCharCode(96).repeat(3);
  console.log(JSON.stringify({ session_id: 's', response: fence + 'json\n{"a":"from gemini"}\n' + fence, stats: { models: { m: { tokens: { prompt: 40, candidates: 6 } } } } }));
});
`;

function fakes(tools = ['codex', 'gemini'], { mode = 'ok', login = 'chatgpt' } = {}) {
  const dir = tmp('marshal-fake-bin-');
  for (const t of tools) {
    writeFileSync(join(dir, t), FAKE);
    chmodSync(join(dir, t), 0o755);
  }
  writeFileSync(join(dir, 'mode'), mode);
  writeFileSync(join(dir, 'login'), login);
  const logs = () => (existsSync(join(dir, 'log.jsonl')) ? readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { path: dir, logs, set: (m) => writeFileSync(join(dir, 'mode'), m) };
}
const asks = () => readdirSync(tmpdir()).filter((f) => f.startsWith('marshal-ask-'));

// ---------- the calls ----------

test('ChatGPT through Codex: read-only, no shell, web or subagents, the prompt on stdin, no key in its environment', async () => {
  const f = fakes();
  const before = asks().length;
  const r = await P.ask({ provider: 'chatgpt', model: 'gpt-5.5', schema, system: 'Be brief.', prompt: 'Career notes here', job: 'career' }, { path: f.path });
  assert.deepEqual(r, { output: { a: 'from codex' }, usage: { input: 50, output: 7 }, cost: null });
  const [run] = f.logs();
  const a = run.args;
  assert.equal(a[0], 'exec');
  assert.equal(a[a.indexOf('-m') + 1], 'gpt-5.5');
  assert.equal(a[a.indexOf('-s') + 1], 'read-only');
  for (const flag of ['--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--no-subagents', '--json']) assert.ok(a.includes(flag), flag);
  for (const c of ['web_search=disabled', 'approval_policy=never']) assert.ok(a.some((x, i) => x === c && a[i - 1] === '-c'), c);
  for (const off of ['shell_tool', 'unified_exec', 'multi_agent', 'apps', 'plugins', 'browser_use', 'computer_use'])
    assert.ok(a.some((x, i) => x === off && a[i - 1] === '--disable'), off);
  assert.equal(a.at(-1), '-', 'the prompt comes on stdin, never as an argument');
  assert.ok(!a.join(' ').includes('Career notes'));
  assert.match(a[a.indexOf('-C') + 1], /marshal-ask-[^/]+\/work$/);
  assert.match(run.cwd, /marshal-ask-[^/]+\/work$/);
  assert.deepEqual(run.cwdFiles, [], 'it works in an empty folder');
  assert.equal(run.input, 'Be brief.\n\nCareer notes here');
  assert.deepEqual(JSON.parse(run.schemaFile), schema);
  assert.deepEqual(run.env, { OPENAI_API_KEY: null, GEMINI_API_KEY: null });
  assert.equal(asks().length, before, 'its folder is removed afterwards');
});

test('Google AI through Gemini CLI: every tool denied, no extensions or MCP servers, Marshal\'s own system prompt', async () => {
  const f = fakes();
  const r = await P.ask({ provider: 'googleai', model: 'gemini-2.5-pro', schema, system: 'Sort the mail.', prompt: 'From: a stranger', job: 'mail' }, { path: f.path });
  assert.deepEqual(r, { output: { a: 'from gemini' }, usage: { input: 40, output: 6 }, cost: null });
  const [run] = f.logs();
  const a = run.args;
  assert.ok(a.includes('--skip-trust'));
  assert.equal(a[a.indexOf('-e') + 1], 'none');
  assert.equal(a[a.indexOf('--allowed-mcp-server-names') + 1], 'none');
  assert.equal(a[a.indexOf('-m') + 1], 'gemini-2.5-pro');
  assert.equal(a[a.indexOf('-o') + 1], 'json');
  assert.ok(!a.includes('--yolo') && !a.includes('-y') && !a.includes('--approval-mode'));
  assert.ok(!a.join(' ').includes('stranger'), 'the mail comes on stdin, never as an argument');
  assert.equal(run.policy, CLI.GEMINI_POLICY.trim());
  assert.match(run.policy, /toolName = "\*"\ndecision = "deny"/);
  assert.match(run.policy, /mcpName = "\*"\ndecision = "deny"/);
  assert.match(run.system, /^Sort the mail\.\n\nAnswer with one JSON object/);
  assert.ok(run.system.includes(JSON.stringify(schema)));
  assert.equal(run.input, 'From: a stranger');
  assert.deepEqual(run.cwdFiles, []);
  assert.deepEqual(run.env, { OPENAI_API_KEY: null, GEMINI_API_KEY: null });
});

test('a job a subscription may not do is refused before its tool starts: Codex never reads mail, Grok Build never runs', async () => {
  const f = fakes(['codex', 'gemini', 'grok']);
  for (const [provider, job] of [['chatgpt', 'mail'], ['chatgpt', 'planner'], ['supergrok', 'mail'], ['supergrok', 'career'], ['chatgpt', undefined]]) {
    await assert.rejects(P.ask({ provider, model: 'm-1', schema, prompt: 'p', job }, { path: f.path }), (e) => e.kind === 'not-allowed', `${provider} ${job}`);
  }
  assert.deepEqual(f.logs(), []);
  assert.match(P.whyNot('chatgpt', 'mail'), /not offered for Mail: Codex always keeps a file-editing tool/);
  assert.match(P.whyNot('supergrok', 'quick'), /no documented way/);
  assert.equal(P.whyNot('googleai', 'mail'), '');
  assert.equal(P.whyNot('gemini', 'mail'), '');
});

test('not installed, not signed in and a usage limit each say so; a token in the tool\'s output never gets through', async () => {
  const empty = tmp('marshal-no-bin-');
  await assert.rejects(P.ask({ provider: 'chatgpt', model: 'gpt-5.5', schema, prompt: 'p', job: 'quick' }, { path: empty }),
    (e) => e.kind === 'missing' && /Codex is not installed: npm i -g @openai\/codex, then codex login/.test(e.message));
  const f = fakes();
  for (const [provider, job] of [['chatgpt', 'career'], ['googleai', 'mail']]) {
    f.set('limit');
    await assert.rejects(P.ask({ provider, model: 'm-1', schema, prompt: 'p', job }, { path: f.path }), (e) => e.kind === 'limit' && /usage limit reached/.test(e.message), provider);
    f.set('signin');
    await assert.rejects(P.ask({ provider, model: 'm-1', schema, prompt: 'p', job }, { path: f.path }), (e) => e.kind === 'signin' && /^Not signed in to/.test(e.message), provider);
  }
  f.set('leak');
  await assert.rejects(P.ask({ provider: 'chatgpt', model: 'gpt-5.5', schema, prompt: 'p', job: 'quick' }, { path: f.path }),
    (e) => !/SECRETTOKEN|eyJhbGci/.test(e.message) && /\[token\]/.test(e.message));
});

test('think: when the subscription runs out, Claude does the job and the activity log says why', async () => {
  const f = fakes(['gemini'], { mode: 'limit' });
  let argv;
  const out = await T.think({ agent: 'mail', tier: 'googleai:gemini-2.5-pro', schema, prompt: 'mail' },
    { run: async (a) => { argv = a; return JSON.stringify({ total_cost_usd: 0.01, structured_output: { a: 'claude' } }); }, ask: (req) => P.ask(req, { path: f.path }) });
  assert.deepEqual(out, { a: 'claude' });
  assert.equal(argv[argv.indexOf('--model') + 1], 'haiku');
  const [last, prev] = T.activity(2);
  assert.deepEqual([prev.model, prev.provider, prev.did], ['googleai:gemini-2.5-pro', 'googleai', 'failed']);
  assert.match(prev.error, /Google AI usage limit reached/);
  assert.deepEqual([last.model, last.did], ['haiku', 'answered (fallback)']);
  // A subscription answer has tokens and no cost.
  f.set('ok');
  await T.think({ agent: 'mail', tier: 'googleai:gemini-2.5-pro', schema, prompt: 'mail' }, { run: async () => assert.fail('Claude was called'), ask: (req) => P.ask(req, { path: f.path }) });
  const e = T.activity(1)[0];
  assert.deepEqual([e.did, e.tokens, e.cost], ['answered', { input: 40, output: 6 }, undefined]);
});

// ---------- what is set up ----------

test('planStatus: Codex says itself whether it is signed in; the others only by whether their sign-in file is there', () => {
  const home = tmp('marshal-fake-home-');
  mkdirSync(join(home, '.gemini'));
  writeFileSync(join(home, '.gemini', 'oauth_creds.json'), '{"access_token":"ya29.NEVER-READ"}');
  // Unreadable: knowing it is there must be enough.
  chmodSync(join(home, '.gemini', 'oauth_creds.json'), 0o000);
  const f = fakes(['codex', 'gemini', 'grok'], { login: 'chatgpt' });
  const by = Object.fromEntries(CLI.planStatus({ path: f.path, home }).map((p) => [p.id, p]));
  assert.deepEqual([by.chatgpt.installed, by.chatgpt.signedIn], [true, true]);
  assert.deepEqual([by.googleai.installed, by.googleai.signedIn], [true, true]);
  assert.deepEqual([by.supergrok.installed, by.supergrok.signedIn, by.supergrok.offered], [true, false, false]);
  assert.deepEqual(by.chatgpt.jobs, ['career', 'quick']);
  assert.deepEqual(by.googleai.jobs, ['planner', 'mail', 'career', 'quick']);
  assert.equal(by.chatgpt.install, 'npm i -g @openai/codex');
  assert.equal(by.chatgpt.login, 'codex login');
  assert.doesNotMatch(JSON.stringify(by), /NEVER-READ|sk-proj/);
  writeFileSync(join(f.path, 'login'), 'apikey');
  const key = CLI.planStatus({ path: f.path, home }).find((p) => p.id === 'chatgpt');
  assert.deepEqual([key.signedIn, key.note], [false, 'signed in with an API key, not ChatGPT']);
  writeFileSync(join(f.path, 'login'), 'none');
  assert.equal(CLI.planStatus({ path: f.path, home }).find((p) => p.id === 'chatgpt').signedIn, false);
  const none = CLI.planStatus({ path: tmp('marshal-no-bin-'), home });
  assert.ok(none.every((p) => !p.installed && !p.signedIn));
  chmodSync(join(home, '.gemini', 'oauth_creds.json'), 0o600);
});

test('planModels: each tool\'s own list, hidden and automatic picks left out; Grok Build lists nothing', async () => {
  const f = fakes(['codex', 'gemini', 'grok']);
  assert.deepEqual(await P.listModels('chatgpt', { path: f.path }), ['gpt-6-sol', 'gpt-5.5']);
  assert.deepEqual(await P.listModels('googleai', { path: f.path }), ['gemini-2.5-pro', 'gemini-3.5-flash']);
  await assert.rejects(P.listModels('supergrok', { path: f.path }), /no documented way/);
  await assert.rejects(P.listModels('chatgpt', { path: tmp('marshal-no-bin-') }), /Codex is not installed/);
});

// ---------- which jobs may use them ----------

test('settings: a subscription is offered only for the jobs its tool can do without tools', () => {
  assert.deepEqual(P.parseChoice('chatgpt:gpt-5.5'), { provider: 'chatgpt', model: 'gpt-5.5' });
  assert.deepEqual(P.parseChoice('googleai:gemini-2.5-pro'), { provider: 'googleai', model: 'gemini-2.5-pro' });
  for (const id of ['planner', 'mail', 'career']) {
    assert.equal(S.setAgent(id, { tier: 'googleai:gemini-2.5-pro' }).tier, 'googleai:gemini-2.5-pro');
    S.setAgent(id, null);
  }
  assert.equal(S.setAgent('career', { tier: 'chatgpt:gpt-5.5' }).tier, 'chatgpt:gpt-5.5');
  S.setAgent('career', null);
  assert.throws(() => S.setAgent('mail', { tier: 'chatgpt:gpt-5.5' }), /ChatGPT sign-in is not offered for Mail/);
  assert.throws(() => S.setAgent('planner', { tier: 'chatgpt:gpt-5.5' }), /not offered for the Planner/);
  assert.throws(() => S.setAgent('career', { tier: 'supergrok:grok-4' }), /SuperGrok sign-in is not offered/);
  assert.throws(() => S.setAgent('coach', { tier: 'googleai:gemini-2.5-pro' }), /needs a Claude model/);
  assert.equal(S.set('cheap', 'chatgpt:gpt-5.5'), 'chatgpt:gpt-5.5');
  assert.equal(S.set('cheap', 'googleai:gemini-3.5-flash'), 'googleai:gemini-3.5-flash');
  assert.throws(() => S.set('cheap', 'supergrok:grok-4'), /not offered for quick jobs/);
  S.set('cheap', 'auto');
});

// ---------- Connections and marshal doctor ----------

test('connections: each company\'s key, then its sign-in, with the commands that set one up', async () => {
  const f = fakes(['codex'], { login: 'chatgpt' });
  const home = tmp('marshal-fake-home-');
  const ok = { status: 0, stdout: '', stderr: '' };
  const list = await checkConnections({ run: () => ok, helper: async () => ({}), helperReady: () => false, helperCurrent: () => true, telegram: () => null,
    desktop: () => ({}), fetchOk: async () => false, platform: 'linux', hasKey: (id) => id === 'openai', models: async () => ['gpt-5'],
    plans: () => CLI.planStatus({ path: f.path, home }),
    cfg: { agents: { career: { tier: 'chatgpt:gpt-5.5' }, mail: { tier: 'googleai:gemini-2.5-pro' } } } });
  const ids = list.filter((c) => c.group === 'providers').map((c) => c.id);
  assert.deepEqual(ids, ['provider:gemini', 'plan:googleai', 'provider:xai', 'plan:supergrok', 'provider:openai', 'plan:chatgpt', 'provider:openrouter']);
  const c = Object.fromEntries(list.map((x) => [x.id, x]));
  assert.equal(c['plan:chatgpt'].ok, true);
  assert.equal(c['plan:chatgpt'].detail, 'Signed in with ChatGPT; used by Career');
  assert.equal(c['provider:openai'].ok, true);
  assert.equal(c['plan:googleai'].ok, false);
  assert.match(c['plan:googleai'].detail, /^Not installed, and Mail is set to it, so Claude does that work/);
  assert.equal(c['plan:googleai'].fix, 'npm i -g @google/gemini-cli, then gemini (then pick Sign in with Google)');
  assert.equal(c['plan:supergrok'].ok, null);
  assert.match(c['plan:supergrok'].fix, /no documented way/);
  assert.equal(c['plan:chatgpt'].name, 'ChatGPT sign-in (Codex)');
});
