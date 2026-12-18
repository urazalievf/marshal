import { owner } from './settings.mjs';
import { spawnSync } from 'node:child_process';
import { repoRoot } from './paths.mjs';
import { pickModel, authArgs } from './router.mjs';
import { parseChoice, ask as askProvider } from './providers.mjs';
import { record } from './think.mjs';

const KINDS = ['build', 'review', 'design', 'plan', 'ask', 'life'];

export const triageSchema = (projects) => ({
  type: 'object',
  properties: {
    project: { type: 'string', enum: [...projects.map((p) => p.id), 'none'] },
    kind: { type: 'string', enum: KINDS },
    instruction: { type: 'string' },
  },
  required: ['project', 'kind', 'instruction'],
  additionalProperties: false,
});

const prompt = (text, projects) =>
  [
    `Route one request from ${owner()} to the project it is about.`,
    'Projects:',
    ...projects.map((p) => `- ${p.id}: ${p.name}${p.aliases?.length ? ` (also: ${p.aliases.join(', ')})` : ''}${p.active ? '' : ' [parked]'}`),
    'Kinds: build (change something), review (pro grade review), design (look and feel), plan (plan only),',
    'ask (a question, no changes), life (not about any project: errands, health, money, family).',
    'instruction: the request in his own words with any project prefix removed. Do not add steps.',
    'Use project "none" when no project fits.',
    '',
    `Request: ${text}`,
  ].join('\n');

const haikuRunner = (args) =>
  spawnSync('claude', args, { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 }).stdout || '';

async function askLocal(local, text, projects) {
  const res = await fetch(`${local.url}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: local.model, stream: false, format: triageSchema(projects),
      messages: [{ role: 'user', content: prompt(text, projects) }] }),
    signal: AbortSignal.timeout(60_000),
  });
  return JSON.parse((await res.json()).message.content);
}

export async function localUp(local) {
  if (!local?.enabled || !local.model) return false;
  try {
    const r = await fetch(`${local.url}/api/tags`, { signal: AbortSignal.timeout(3_000) });
    return r.ok;
  } catch {
    return false;
  }
}

const haiku = (text, projects, config, runner) => {
  const out = runner(['-p', '--model', config.models.haiku, '--tools', '', '--strict-mcp-config',
    '--no-session-persistence', '--output-format', 'json',
    '--json-schema', JSON.stringify(triageSchema(projects)), ...authArgs('haiku', config), '--',
    prompt(text, projects)]);
  return JSON.parse(out).structured_output || null;
};

// Another company's model, when quick jobs are set to one. If it fails, Haiku sorts the line instead.
async function viaProvider(model, text, projects, config, runner, ask) {
  const c = parseChoice(model);
  const entry = { agent: 'triage', model, provider: c.provider, read: ['1 inbox line'] };
  try {
    const r = await ask({ provider: c.provider, model: c.model, schema: triageSchema(projects), prompt: prompt(text, projects), job: 'quick' });
    record({ ...entry, did: 'answered', tokens: r.usage, ...(r.cost !== null && r.cost !== undefined ? { cost: Math.round(r.cost * 10_000) / 10_000 } : {}) });
    return { answer: r.output, tier: 'provider' };
  } catch (e) {
    record({ ...entry, did: 'failed', error: String(e.message || e).slice(0, 200) });
    return { answer: haiku(text, projects, config, runner), tier: 'haiku' };
  }
}

export async function triage(text, projects, config, { runner = haikuRunner, localUp: up = false, ask = askProvider } = {}) {
  const choice = pickModel('triage', { weekRuns: {}, config, localUp: up, providers: true });
  let answer = null;
  let tier = choice.tier;
  try {
    if (choice.tier === 'provider') ({ answer, tier } = await viaProvider(choice.model, text, projects, config, runner, ask));
    else if (choice.tier === 'local') answer = await askLocal(config.local, text, projects);
    else answer = haiku(text, projects, config, runner);
  } catch {
    return null;
  }
  if (!answer || !answer.kind) return null;
  return { project: answer.project === 'none' ? null : answer.project, kind: answer.kind,
    instruction: answer.instruction, tier };
}
