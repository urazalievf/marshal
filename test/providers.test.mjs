import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-prov-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const P = await import('../lib/providers.mjs');
const S = await import('../lib/settings.mjs');
const T = await import('../lib/think.mjs');
const C = await import('../lib/ceo.mjs');
const { triage, triageSchema } = await import('../lib/triage.mjs');
const { pickModel, loadModels } = await import('../lib/router.mjs');
const { mailSchema } = await import('../lib/mail.mjs');
const { questionSchema } = await import('../lib/life.mjs');
const { providerUsage } = await import('../lib/insights.mjs');
const { createServer } = await import('../lib/server.mjs');
const { loadProjects } = await import('../lib/registry.mjs');

const KEY = 'sk-test-SECRET-1234567890abcdef';
const keyOf = () => KEY;
const answer = (content, usage = { prompt_tokens: 120, completion_tokens: 30 }) => ({ ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content } }], usage }) });
const spy = (res) => {
  const calls = [];
  const go = async (url, init) => { calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null }); return typeof res === 'function' ? res(url, init) : res; };
  return { go, calls };
};
const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };

// ---------- the provider client ----------

test('parseChoice takes only a known provider and a plain model id', () => {
  assert.deepEqual(P.parseChoice('gemini:gemini-2.5-flash'), { provider: 'gemini', model: 'gemini-2.5-flash' });
  assert.deepEqual(P.parseChoice('openrouter:deepseek/deepseek-chat'), { provider: 'openrouter', model: 'deepseek/deepseek-chat' });
  assert.deepEqual(P.parseChoice('xai:grok-4'), { provider: 'xai', model: 'grok-4' });
  for (const bad of ['opus', 'haiku', 'local', 'anthropic:claude', 'gemini:', ':x', 'gemini:a b', 'gemini:$(rm -rf)', `openai:${'x'.repeat(121)}`, null, 7])
    assert.equal(P.parseChoice(bad), null, String(bad));
});

test('ask: one Chat Completions call with the key only in the header, the schema strict, the system line first', async () => {
  const { go, calls } = spy(answer('{"a":"yes"}'));
  const r = await P.ask({ provider: 'gemini', model: 'gemini-2.5-flash', schema, system: 'Be brief.', prompt: 'Hello' }, { fetch: go, key: keyOf });
  assert.deepEqual(r, { output: { a: 'yes' }, usage: { input: 120, output: 30 }, cost: null });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
  assert.ok(!calls[0].init.body.includes(KEY), 'the key is never in the body');
  assert.equal(calls[0].body.model, 'gemini-2.5-flash');
  assert.deepEqual(calls[0].body.messages, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hello' }]);
  assert.deepEqual(calls[0].body.response_format, { type: 'json_schema', json_schema: { name: 'answer', schema, strict: true } });
  assert.equal(calls[0].body.usage, undefined);
});

test('ask: each provider has its own address; OpenRouter is asked for its cost', async () => {
  const bases = { xai: 'https://api.x.ai/v1', openai: 'https://api.openai.com/v1', openrouter: 'https://openrouter.ai/api/v1' };
  for (const [id, base] of Object.entries(bases)) {
    const { go, calls } = spy(answer('{"a":"x"}', { prompt_tokens: 1, completion_tokens: 2, ...(id === 'openrouter' ? { cost: 0.0042 } : {}) }));
    const r = await P.ask({ provider: id, model: 'm', schema, prompt: 'p' }, { fetch: go, key: keyOf });
    assert.equal(calls[0].url, `${base}/chat/completions`);
    assert.deepEqual(calls[0].body.messages, [{ role: 'user', content: 'p' }]);
    if (id === 'openrouter') {
      assert.deepEqual(calls[0].body.usage, { include: true });
      assert.equal(r.cost, 0.0042);
    } else assert.equal(r.cost, null);
  }
});

test('ask: a fenced or split answer is read; a schema that is not strict-ready is sent with strict off', async () => {
  const fenced = spy(answer('```json\n{"a":"fenced"}\n```'));
  assert.deepEqual((await P.ask({ provider: 'xai', model: 'grok-4', schema, prompt: 'p' }, { fetch: fenced.go, key: keyOf })).output, { a: 'fenced' });
  const parts = spy(answer([{ type: 'text', text: '{"a":' }, { type: 'text', text: '"parts"}' }]));
  assert.deepEqual((await P.ask({ provider: 'openai', model: 'm', schema, prompt: 'p' }, { fetch: parts.go, key: keyOf })).output, { a: 'parts' });
  const loose = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a'], additionalProperties: false };
  const l = spy(answer('{"a":"x"}'));
  await P.ask({ provider: 'openai', model: 'm', schema: loose, prompt: 'p' }, { fetch: l.go, key: keyOf });
  assert.equal(l.calls[0].body.response_format.json_schema.strict, false);
});

test('every schema Marshal sends to a provider is strict-ready', () => {
  const projects = loadProjects();
  for (const s of [mailSchema, C.ceoSchema(projects.map((p) => p.id)), triageSchema(projects),
    { type: 'object', properties: { questions: questionSchema }, required: ['questions'], additionalProperties: false }])
    assert.equal(P.strictOk(s), true, JSON.stringify(s).slice(0, 80));
});

test('ask: no key, an HTTP error, a network error and a non-JSON answer are plain errors that never carry the key', async () => {
  await assert.rejects(() => P.ask({ provider: 'gemini', model: 'm', schema, prompt: 'p' }, { fetch: async () => assert.fail('called'), key: () => null }),
    /No Google Gemini key in the Keychain/);
  const echo = { ok: false, status: 401, json: async () => ({ error: { message: `Incorrect API key provided: ${KEY}` } }) };
  const e1 = await P.ask({ provider: 'openai', model: 'm', schema, prompt: 'p' }, { fetch: async () => echo, key: keyOf }).catch((e) => e);
  assert.match(e1.message, /^OpenAI answered 401: Incorrect API key provided/);
  assert.ok(!e1.message.includes(KEY));
  const e2 = await P.ask({ provider: 'xai', model: 'm', schema, prompt: 'p' }, { fetch: async () => { throw new Error(`socket closed for ${KEY}`); }, key: keyOf }).catch((e) => e);
  assert.match(e2.message, /^xAI Grok could not be reached/);
  assert.ok(!e2.message.includes(KEY));
  const e3 = await P.ask({ provider: 'xai', model: 'm', schema, prompt: 'p' }, { fetch: async () => answer('sorry, no'), key: keyOf }).catch((e) => e);
  assert.match(e3.message, /not JSON/);
});

test('listModels: chat models only, sorted, with Gemini\'s models/ prefix dropped', async () => {
  const { go, calls } = spy({ ok: true, status: 200, json: async () => ({ data: [
    { id: 'models/gemini-2.5-pro' }, { id: 'models/gemini-2.5-flash' }, { id: 'models/text-embedding-004' }, { id: 'models/imagen-4' },
    { id: 'models/gemini-2.5-flash-preview-tts' }, { id: 'models/veo-3' }, { id: 'models/gemini-2.5-flash' }] }) });
  assert.deepEqual(await P.listModels('gemini', { fetch: go, key: keyOf }), ['gemini-2.5-flash', 'gemini-2.5-pro']);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/models');
  assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
  const oa = spy({ ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-5' }, { id: 'whisper-1' }, { id: 'dall-e-3' }, { id: 'omni-moderation-latest' }, { id: 'gpt-4o-mini-tts' }] }) });
  assert.deepEqual(await P.listModels('openai', { fetch: oa.go, key: keyOf }), ['gpt-5']);
  await assert.rejects(() => P.listModels('openai', { fetch: oa.go, key: () => null }), /No OpenAI key/);
});

test('status and the Terminal line never hold a key', () => {
  const list = P.status({ has: (id) => id === 'gemini' });
  assert.deepEqual(list.map((x) => [x.id, x.connected]), [['gemini', true], ['xai', false], ['openai', false], ['openrouter', false]]);
  assert.equal(list[0].addKey, 'security add-generic-password -U -a marshal -s marshal-gemini-api -w');
  assert.ok(list.every((x) => x.addKey.endsWith(' -w') && x.keys.startsWith('https://')));
  assert.ok(!JSON.stringify(list).includes('sk-'));
});

// ---------- which agents may use them ----------

test('settings: the planner, mail and career may use a provider model; agents with connector tools may not', () => {
  for (const id of ['planner', 'mail', 'career']) {
    assert.equal(S.setAgent(id, { tier: 'gemini:gemini-2.5-flash' }).tier, 'gemini:gemini-2.5-flash');
    S.setAgent(id, null);
  }
  for (const id of ['coach', 'money', 'balances'])
    assert.throws(() => S.setAgent(id, { tier: 'xai:grok-4' }), /needs a Claude model/);
  assert.throws(() => S.setAgent('mail', { tier: 'anthropic:claude' }), /Model must be one of/);
  assert.equal(S.setAgent('mail', { tier: 'sonnet' }).tier, 'sonnet');
  S.setAgent('mail', null);
  assert.deepEqual(S.agents().filter((a) => a.providers).map((a) => a.id).sort(), ['career', 'mail', 'planner']);
});

test('settings: quick jobs take auto, Haiku or a provider model', () => {
  assert.equal(S.get('cheap'), 'auto');
  assert.equal(S.set('cheap', 'openrouter:deepseek/deepseek-chat'), 'openrouter:deepseek/deepseek-chat');
  assert.equal(loadModels().cheap, 'openrouter:deepseek/deepseek-chat');
  assert.throws(() => S.set('cheap', 'opus'), /Quick jobs must be one of/);
  S.set('cheap', 'auto');
});

test('a project run never gets a provider model, whatever quick jobs say', () => {
  const config = { ...loadModels(), cheap: 'gemini:gemini-2.5-flash', kinds: { ...loadModels().kinds, build: 'cheap' } };
  assert.equal(pickModel('triage', { weekRuns: {}, config, localUp: false }).tier, 'haiku');
  assert.equal(pickModel('build', { weekRuns: {}, config, localUp: false }).tier, 'haiku');
  assert.deepEqual(pickModel('triage', { weekRuns: {}, config, localUp: true, providers: true }),
    { tier: 'provider', model: 'gemini:gemini-2.5-flash', fallback: 'haiku' });
  const local = { ...loadModels(), cheap: 'haiku', local: { enabled: true, model: 'qwen3:8b', url: 'x' } };
  assert.equal(pickModel('triage', { weekRuns: {}, config: local, localUp: true, providers: true }).tier, 'haiku');
});

// ---------- the calls ----------

const claudeAnswer = (out) => async () => JSON.stringify({ total_cost_usd: 0.01, structured_output: out });

test('think: a provider answer is used as is, with its tokens kept and no Claude call', async () => {
  let asked;
  const out = await T.think({ agent: 'mail', tier: 'gemini:gemini-2.5-flash', schema, prompt: 'mail', system: 'sys', read: ['1 message'] },
    { run: async () => assert.fail('Claude was called'), ask: async (a) => { asked = a; return { output: { a: 'g' }, usage: { input: 9, output: 3 }, cost: null }; } });
  assert.deepEqual(out, { a: 'g' });
  assert.deepEqual(asked, { provider: 'gemini', model: 'gemini-2.5-flash', schema, system: 'sys', prompt: 'mail', job: 'mail' });
  const e = T.activity(1)[0];
  assert.equal(e.model, 'gemini:gemini-2.5-flash');
  assert.equal(e.provider, 'gemini');
  assert.deepEqual(e.tokens, { input: 9, output: 3 });
  assert.equal(e.did, 'answered');
  assert.equal(e.cost, undefined);
});

test('think: when the provider fails, the agent\'s own Claude model does the job once, and both are logged', async () => {
  let argv;
  const out = await T.think({ agent: 'mail', tier: 'xai:grok-4', schema, prompt: 'mail' },
    { run: async (a) => { argv = a; return claudeAnswer({ a: 'claude' })(); }, ask: async () => { throw new Error('xAI Grok answered 500'); } });
  assert.deepEqual(out, { a: 'claude' });
  assert.equal(argv[argv.indexOf('--model') + 1], 'haiku');
  const [last, prev] = T.activity(2);
  assert.deepEqual([prev.model, prev.did], ['xai:grok-4', 'failed']);
  assert.match(prev.error, /answered 500/);
  assert.deepEqual([last.model, last.did], ['haiku', 'answered (fallback)']);
  assert.equal(T.fallbackTier('career'), 'opus');
  assert.equal(T.fallbackTier('nobody'), 'haiku');
});

test('think: a provider is never handed connector tools; that call goes to Claude', async () => {
  let called = false;
  await T.think({ agent: 'coach', tier: 'gemini:x', schema, prompt: 'p', tools: ['mcp__claude_ai_Google_Sheets__get_values'] },
    { run: claudeAnswer({ a: 'c' }), ask: async () => { called = true; return { output: {}, usage: {} }; } });
  assert.equal(called, false);
  assert.match(T.activity(2)[1].error, /cannot use connector tools/);
});

test('planner on a provider: same schema, no tools, its model on the plan; a failure falls back to Opus', async () => {
  const projects = loadProjects();
  const gather = () => C.gatherContext(projects, { issues: () => [], readHub: () => '', openPrs: [], runs: [], brief: 'B', now: new Date('2026-12-16T13:00:00Z') });
  const task = { summary: 's', weekReview: '', tasks: [{ project: projects.find((p) => p.active).id, kind: 'build', title: 'T', instruction: 'I', why: 'w' }] };
  S.setAgent('planner', { tier: 'gemini:gemini-2.5-pro' });
  const asked = [];
  const provider = async (a) => { asked.push(a); return { output: a.schema.properties.tasks ? task : { questions: [] }, usage: { input: 1, output: 1 }, cost: null }; };
  const plan = await C.runCeo({ now: new Date('2026-12-16T13:00:00Z') }, { runner: () => assert.fail('Claude was called'), gather, provider });
  assert.equal(plan.model, 'gemini:gemini-2.5-pro');
  assert.equal(plan.tasks.length, 1);
  assert.equal(asked[0].provider, 'gemini');
  assert.equal(asked[0].model, 'gemini-2.5-pro');
  assert.ok(asked[0].schema.properties.tasks);
  assert.match(asked[0].prompt, /Projects:/);

  let argv;
  const runner = (a) => { argv = a; return JSON.stringify({ total_cost_usd: 0.3, structured_output: /"tasks"/.test(a[a.indexOf('--json-schema') + 1]) ? task : { questions: [] } }); };
  const fell = await C.runCeo({ now: new Date('2026-12-16T13:00:00Z') }, { runner, gather, provider: async () => { throw new Error('Google Gemini answered 503'); } });
  assert.equal(fell.model, 'opus');
  assert.equal(argv[argv.indexOf('--model') + 1], 'opus');
  assert.ok(T.activity(10).some((e) => e.agent === 'planner' && e.did === 'planned the day (fallback)'));
  assert.ok(T.activity(10).some((e) => e.agent === 'planner' && e.did === 'failed' && e.model === 'gemini:gemini-2.5-pro'));
  // An answer without a task list counts as a failure, so Opus plans.
  const empty = await C.runCeo({ now: new Date('2026-12-16T13:00:00Z') }, { runner, gather, provider: async () => ({ output: { nope: 1 }, usage: {} }) });
  assert.equal(empty.model, 'opus');
  S.setAgent('planner', null);
});

test('inbox sorting on a provider, with Haiku when it fails', async () => {
  const projects = loadProjects();
  const id = projects[0].id;
  const config = { ...loadModels(), cheap: 'openai:gpt-5-mini' };
  let asked;
  const r = await triage('fix the login color', projects, config, { runner: () => assert.fail('Claude was called'),
    ask: async (a) => { asked = a; return { output: { project: id, kind: 'build', instruction: 'fix the login color' }, usage: { input: 5, output: 5 }, cost: null }; } });
  assert.deepEqual(r, { project: id, kind: 'build', instruction: 'fix the login color', tier: 'provider' });
  assert.deepEqual([asked.provider, asked.model], ['openai', 'gpt-5-mini']);
  let argv;
  const runner = (a) => { argv = a; return JSON.stringify({ structured_output: { project: 'none', kind: 'life', instruction: 'x' } }); };
  const f = await triage('buy milk', projects, config, { runner, ask: async () => { throw new Error('OpenAI answered 429'); } });
  assert.deepEqual([f.project, f.tier], [null, 'haiku']);
  assert.equal(argv[argv.indexOf('--model') + 1], 'haiku');
});

// ---------- what the console gets ----------

test('providerUsage: tokens per day in thousands and cost per provider; Claude entries and old days are left out', () => {
  const now = new Date('2026-12-17T18:00:00Z');
  const list = [
    { at: '2026-12-17T15:00:00Z', agent: 'mail', model: 'gemini:gemini-2.5-flash', provider: 'gemini', tokens: { input: 1200, output: 300 } },
    { at: '2026-12-17T16:00:00Z', agent: 'triage', model: 'openrouter:deepseek/deepseek-chat', provider: 'openrouter', tokens: { input: 400, output: 100 }, cost: 0.0012 },
    { at: '2026-12-16T16:00:00Z', agent: 'mail', model: 'gemini:gemini-2.5-flash', tokens: { input: 1000, output: 0 } },
    { at: '2026-12-17T16:00:00Z', agent: 'mail', model: 'haiku', cost: 0.5 },
    { at: '2026-12-01T16:00:00Z', agent: 'mail', model: 'xai:grok-4', tokens: { input: 99999, output: 0 } },
  ];
  list.push({ at: '2026-12-17T17:00:00Z', agent: 'career', model: 'chatgpt:gpt-5.5', provider: 'chatgpt', tokens: { input: 800, output: 200 } });
  const u = providerUsage(list, now, 7);
  assert.equal(u.tokens.length, 7);
  const none = { chatgpt: 0, googleai: 0, supergrok: 0 };
  assert.deepEqual(u.tokens.at(-1), { day: '2026-12-17', gemini: 1.5, xai: 0, openai: 0, openrouter: 0.5, ...none, chatgpt: 1 });
  assert.equal(u.tokens.at(-2).gemini, 1);
  // A subscription call is counted, with no cost: the plan covers it.
  assert.deepEqual(u.cost, { gemini: 0, xai: 0, openai: 0, openrouter: 0.0012, ...none });
  assert.deepEqual(u.calls, { gemini: 2, xai: 0, openai: 0, openrouter: 1, ...none, chatgpt: 1 });
});

let server;
let port;
const sessions = { 'tok-partner': { id: 'w', name: 'Partner', role: 'manager', areas: ['work', 'home', 'money', 'calendar'], session: 'tok-partner' } };
const seen = [];
before(async () => {
  server = createServer({
    peerOf: (req) => req.headers['x-test-peer'] || 'local',
    sessionPerson: (s) => sessions[s] || null,
    page: () => '<!doctype html>', asset: () => null,
    providers: () => ({ providers: P.status({ has: () => true }), okAgents: [...S.PROVIDER_OK], cheap: 'auto' }),
    providerModels: (body, who) => { seen.push([body, who?.role]); return { ok: true, models: ['gemini-2.5-flash'] }; },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => server.close());

const req = (method, path, { body, peer, cookie } = {}) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, method, path,
    headers: { host: peer ? `192.168.1.74:${port}` : `127.0.0.1:${port}`, ...(peer ? { 'x-test-peer': peer } : {}),
      ...(cookie ? { cookie: `marshal_session=${cookie}` } : {}), ...(data ? { 'content-type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'x-marshal': '1' } : {}) } },
  (res) => { let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
  r.on('error', reject);
  if (data) r.write(data);
  r.end();
});

test('server: the owner gets the providers and their models; nobody he shares with does; no key in any answer', async () => {
  const a = await req('GET', '/api/providers');
  assert.equal(a.status, 200);
  const j = JSON.parse(a.text);
  assert.deepEqual(j.okAgents.sort(), ['career', 'mail', 'planner']);
  assert.equal(j.providers.length, 4);
  assert.ok(j.providers.every((x) => x.connected === true && x.addKey && !('key' in x)));
  const m = await req('POST', '/api/providers/models', { body: { provider: 'gemini' } });
  assert.equal(m.status, 200);
  assert.deepEqual(JSON.parse(m.text), { ok: true, models: ['gemini-2.5-flash'] });
  assert.deepEqual(seen[0], [{ provider: 'gemini' }, 'owner']);
  const no = await req('GET', '/api/providers', { peer: 'remote', cookie: 'tok-partner' });
  assert.equal(no.status, 403);
  assert.match(no.text, /not shared with you/);
  assert.equal((await req('POST', '/api/providers/models', { peer: 'remote', cookie: 'tok-partner', body: { provider: 'gemini' } })).status, 403);
  assert.equal(seen.length, 1);
});
