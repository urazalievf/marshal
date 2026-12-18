import { execFileSync } from 'node:child_process';

// Models from other companies, for the agents that work without tools: each one is called through its OpenAI-compatible
// Chat Completions API, with the answer held to a JSON schema. The key lives in the macOS Keychain, added by the person
// in Terminal. Marshal reads it only to call that provider, puts it only in the Authorization header, and never logs,
// returns or stores it.

export const PROVIDERS = {
  gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', keychain: 'marshal-gemini-api', keys: 'https://aistudio.google.com/apikey' },
  xai: { name: 'xAI Grok', base: 'https://api.x.ai/v1', keychain: 'marshal-xai-api', keys: 'https://console.x.ai' },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', keychain: 'marshal-openai-api', keys: 'https://platform.openai.com/api-keys' },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', keychain: 'marshal-openrouter-api', keys: 'https://openrouter.ai/keys' },
};

const MODEL = /^[\w.\-/:@]{1,120}$/;

// "gemini:gemini-2.5-flash" -> { provider: 'gemini', model: 'gemini-2.5-flash' }. Anything else, a Claude tier included: null.
export function parseChoice(s) {
  if (typeof s !== 'string') return null;
  const i = s.indexOf(':');
  if (i < 1) return null;
  const provider = s.slice(0, i);
  const model = s.slice(i + 1);
  return Object.hasOwn(PROVIDERS, provider) && MODEL.test(model) ? { provider, model } : null;
}

const named = (provider) => {
  const p = PROVIDERS[provider];
  if (!p) throw new Error(`No such provider: ${provider}`);
  return p;
};

// The line the person runs in Terminal. There is no key on it: macOS asks for it, hidden, so it never lands in the
// shell history.
export const addKeyCommand = (provider) => `security add-generic-password -U -a marshal -s ${named(provider).keychain} -w`;

// No shell, so nothing in the service name can run. Missing: null.
export function readKey(provider) {
  try {
    const k = execFileSync('security', ['find-generic-password', '-s', named(provider).keychain, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim();
    return k || null;
  } catch {
    return null;
  }
}

// Whether a key is there, without reading it: without -w, security prints only the item's attributes.
export function hasKey(provider) {
  try {
    execFileSync('security', ['find-generic-password', '-s', named(provider).keychain], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

// A key never reaches an error message, even when a provider repeats it back.
const scrub = (text, key) => {
  let s = String(text ?? '');
  if (key) s = s.split(key).join('[key]');
  return s.replace(/\b(sk|xai|AIza)[-_A-Za-z0-9]{12,}/g, '[key]');
};

// Strict mode needs every object closed and every property required. A schema that is not gets strict: false rather
// than a changed shape.
export function strictOk(schema) {
  if (!schema || typeof schema !== 'object') return true;
  if (Array.isArray(schema)) return schema.every(strictOk);
  const types = [].concat(schema.type || []);
  if (types.includes('object') || schema.properties) {
    const keys = Object.keys(schema.properties || {});
    if (schema.additionalProperties !== false) return false;
    const req = new Set(schema.required || []);
    if (!keys.every((k) => req.has(k))) return false;
  }
  return Object.entries(schema).every(([k, v]) => (k === 'enum' || k === 'required' ? true : strictOk(v)));
}

const jsonOf = (text) => {
  const s = String(text ?? '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  return JSON.parse(fenced ? fenced[1] : s);
};

async function failure(res, p, key) {
  let msg = '';
  try {
    const j = await res.json();
    msg = j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '') || '';
  } catch {
    msg = '';
  }
  return new Error(scrub(`${p.name} answered ${res.status}${msg ? `: ${String(msg).slice(0, 160)}` : ''}`, key));
}

// One call. Returns the parsed answer, the tokens and, where the provider reports it (OpenRouter), the cost in dollars.
export async function ask({ provider, model, schema, system, prompt }, { fetch: go = globalThis.fetch, key: keyOf = readKey } = {}) {
  const p = named(provider);
  const key = keyOf(provider);
  if (!key) throw new Error(`No ${p.name} key in the Keychain`);
  const body = {
    model,
    messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
    response_format: { type: 'json_schema', json_schema: { name: 'answer', schema, strict: strictOk(schema) } },
    ...(provider === 'openrouter' ? { usage: { include: true } } : {}),
  };
  let res;
  try {
    res = await go(`${p.base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10 * 60_000),
    });
  } catch (e) {
    throw new Error(scrub(`${p.name} could not be reached: ${e?.message || e}`, key));
  }
  if (!res.ok) throw await failure(res, p, key);
  let j;
  try {
    j = await res.json();
  } catch {
    throw new Error(`${p.name} answered with something that is not JSON`);
  }
  const content = j?.choices?.[0]?.message?.content;
  let output;
  try {
    output = jsonOf(Array.isArray(content) ? content.map((c) => c?.text || '').join('') : content);
  } catch {
    throw new Error(scrub(`${p.name} answered with something that is not JSON: ${String(content ?? '').slice(0, 120)}`, key));
  }
  if (!output || typeof output !== 'object') throw new Error(`${p.name} gave no usable answer`);
  const u = j.usage || {};
  return {
    output,
    usage: { input: Number(u.prompt_tokens) || 0, output: Number(u.completion_tokens) || 0 },
    cost: u.cost === undefined || u.cost === null || !Number.isFinite(Number(u.cost)) ? null : Number(u.cost),
  };
}

const NOT_CHAT = /embed|tts|image|audio|moderation|whisper|dall-e|imagen|veo|transcribe|realtime|speech|search-preview/i;

// The chat models a key can use, sorted.
export async function listModels(provider, { fetch: go = globalThis.fetch, key: keyOf = readKey } = {}) {
  const p = named(provider);
  const key = keyOf(provider);
  if (!key) throw new Error(`No ${p.name} key in the Keychain`);
  let res;
  try {
    res = await go(`${p.base}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new Error(scrub(`${p.name} could not be reached: ${e?.message || e}`, key));
  }
  if (!res.ok) throw await failure(res, p, key);
  const j = await res.json().catch(() => ({}));
  const ids = (Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [])
    .map((m) => String(m?.id || m?.name || '').replace(/^models\//, ''))
    .filter((id) => id && MODEL.test(id) && !NOT_CHAT.test(id));
  return [...new Set(ids)].sort();
}

// What Settings shows: connected or not, and how to connect. Never the key.
export const status = ({ has = hasKey } = {}) => Object.entries(PROVIDERS).map(([id, p]) => ({
  id, name: p.name, connected: Boolean(has(id)), keychain: p.keychain, addKey: addKeyCommand(id), keys: p.keys,
}));

export const providerName = (provider) => PROVIDERS[provider]?.name || provider;
