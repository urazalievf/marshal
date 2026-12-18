import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { paths } from './paths.mjs';
import { loadModels, authArgs } from './router.mjs';
import { paused, AGENTS } from './settings.mjs';
import { parseChoice, providerName, ask as askProvider } from './providers.mjs';
import { DAY } from './when.mjs';

// One model call for a specialist. The prompt goes through stdin (an argument list can be read by any process), the
// answer must fit a schema, and there are no tools. Money and the coach get a short list of connector read tools;
// anything not on the list is refused because nobody is there to allow it.

export function thinkArgv({ model, schema, tools = [], system, auth = [] }) {
  return ['-p', '--model', model, '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    ...(system ? ['--system-prompt', system] : []),
    ...(tools.length
      ? ['--tools', 'ToolSearch', '--permission-mode', 'manual', '--allowedTools', tools.join(',')]
      : ['--tools', '', '--strict-mcp-config']),
    ...auth];
}

const runClaude = (argv, input) => new Promise((resolve, reject) => {
  mkdirSync(paths().home, { recursive: true });
  const p = spawn('claude', argv, { cwd: paths().home, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  const t = setTimeout(() => p.kill(), 10 * 60_000);
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('error', reject);
  p.on('close', () => { clearTimeout(t); return out ? resolve(out) : reject(new Error(err.trim().slice(0, 200) || 'no answer from Claude')); });
  // Claude can exit before it has read everything; that is reported by close, not by a crash here.
  p.stdin.on('error', () => {});
  p.stdin.end(input);
});

export function record(entry) {
  mkdirSync(paths().home, { recursive: true });
  appendFileSync(paths().activity, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 });
}

export function activity(limit = 200) {
  try {
    return readFileSync(paths().activity, 'utf8').trim().split('\n').slice(-limit).reverse()
      .flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  } catch {
    return [];
  }
}

export function pruneActivity(days, now = new Date()) {
  const all = activity(100_000);
  const keep = all.filter((a) => now - new Date(a.at) < days * DAY).reverse();
  if (keep.length < all.length) writeFileSync(paths().activity, keep.map((a) => `${JSON.stringify(a)}\n`).join(''), { mode: 0o600 });
}

async function claude({ agent, tier, prompt, schema, system, tools, read, did = 'answered' }, run) {
  const config = loadModels();
  const entry = { agent, model: tier, read };
  try {
    const j = JSON.parse(await run(thinkArgv({ model: config.models[tier], schema, system, tools, auth: authArgs(tier, config) }), prompt));
    entry.cost = Math.round((j.total_cost_usd || 0) * 10_000) / 10_000;
    if (!j.structured_output) throw new Error(String(j.result || 'no usable answer').slice(0, 200));
    record({ ...entry, did });
    return j.structured_output;
  } catch (e) {
    record({ ...entry, did: 'failed', error: String(e.message || e).slice(0, 200) });
    throw e;
  }
}

const CLAUDE_TIERS = ['haiku', 'sonnet', 'opus', 'fable'];
// When another company's model fails, the agent's own Claude model does the job once.
export const fallbackTier = (agent) => (CLAUDE_TIERS.includes(AGENTS[agent]?.tier) ? AGENTS[agent].tier : 'haiku');

// tier is a Claude tier, or "<provider>:<model>" for an agent without tools. A provider never gets tools: the connectors
// are Claude's, so such a call goes to Claude instead.
export async function think({ agent, tier, prompt, schema, system, tools, read = [] }, { run = runClaude, ask = askProvider } = {}) {
  if (paused()) throw new Error('Marshal is paused');
  const choice = parseChoice(tier);
  if (!choice) return claude({ agent, tier, prompt, schema, system, tools, read }, run);
  const entry = { agent, model: tier, provider: choice.provider, read };
  try {
    if (tools?.length) throw new Error(`${providerName(choice.provider)} cannot use connector tools`);
    const r = await ask({ provider: choice.provider, model: choice.model, schema, system, prompt, job: agent });
    record({ ...entry, did: 'answered', tokens: r.usage, ...(r.cost !== null && r.cost !== undefined ? { cost: Math.round(r.cost * 10_000) / 10_000 } : {}) });
    return r.output;
  } catch (e) {
    record({ ...entry, did: 'failed', error: String(e.message || e).slice(0, 200) });
  }
  return claude({ agent, tier: fallbackTier(agent), prompt, schema, system, tools, read, did: 'answered (fallback)' }, run);
}
