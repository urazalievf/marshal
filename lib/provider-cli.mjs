import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { MODEL, jsonOf, scrub, strictOk } from './providers.mjs';

// Subscriptions: a second way in to another company's models, on the plan the person already pays for (ChatGPT,
// Google AI, SuperGrok). Each goes through that company's own command-line tool, which the person installs and signs
// in to in Terminal. Marshal runs the unchanged tool with the prompt on stdin, in an empty folder of its own, and reads
// only the answer. It never opens, copies or sends the sign-in the tool keeps, and never calls the company with it:
// whether someone is signed in comes from the tool's own status command, or from whether its sign-in file exists.
//
// These tools are agents with shell and file tools of their own, and the jobs here must have none. Each tool runs with
// every tool it has turned off, checked against the tool itself:
// - Gemini CLI: an admin policy that denies every tool, so none is sent to the model; no extensions, no MCP servers,
//   and Marshal's own system prompt in place of the coding one. No tools at all, so it may do every job.
// - Codex: read-only sandbox, no shell, no web search, no subagents, no apps, plugins or MCP servers. It still keeps a
//   file-editing tool, which the read-only sandbox refuses. Not tool-free, so it never gets text other people wrote:
//   not Mail, and not the Planner, which reads calendar invites, issues and items from mail.
// - Grok Build: no documented way to answer one prompt with its tools off, so Marshal does not run it.

const JOB_NAME = { planner: 'the Planner', mail: 'Mail', career: 'Career', quick: 'quick jobs' };
export const JOBS = Object.keys(JOB_NAME);

export const PLANS = {
  googleai: { company: 'Google', name: 'Google AI', tool: 'Gemini CLI', bin: 'gemini', install: 'npm i -g @google/gemini-cli',
    login: 'gemini (then pick Sign in with Google)', signInFile: ['.gemini', 'oauth_creds.json'], jobs: JOBS },
  chatgpt: { company: 'OpenAI', name: 'ChatGPT', tool: 'Codex', bin: 'codex', install: 'npm i -g @openai/codex', login: 'codex login',
    jobs: ['career', 'quick'],
    why: 'Codex always keeps a file-editing tool (Marshal runs it read-only, with no shell or web), so it never gets text other people wrote: not Mail, and not the Planner, which reads invites, issues and mail items' },
  supergrok: { company: 'xAI', name: 'SuperGrok', tool: 'Grok Build', bin: 'grok', install: 'install Grok Build from x.ai', login: 'grok login',
    signInFile: ['.grok', 'auth.json'], jobs: [],
    why: 'Grok Build has no documented way yet to answer one prompt with its tools off, so Marshal does not run it. An xAI API key works for every job' },
};

export const isPlan = (id) => Object.hasOwn(PLANS, id);
export const planCan = (id, job) => isPlan(id) && PLANS[id].jobs.includes(job);
export function planWhyNot(id, job) {
  if (!isPlan(id) || planCan(id, job)) return '';
  const p = PLANS[id];
  return `${p.name} sign-in is not offered for ${JOB_NAME[job] || job}: ${p.why || 'it is not set up for that job'}`;
}

// Where the tools are looked for: the PATH, then where Homebrew and npm put them, since background jobs get a short PATH.
export const searchPath = () => [...String(process.env.PATH || '').split(delimiter), '/opt/homebrew/bin', '/usr/local/bin',
  join(homedir(), '.local', 'bin')].filter(Boolean).join(delimiter);

export function findBin(name, path = searchPath()) {
  for (const dir of String(path).split(delimiter)) {
    if (!dir) continue;
    const f = join(dir, name);
    try {
      accessSync(f, constants.X_OK);
      if (statSync(f).isFile()) return f;
    } catch {
      // not here
    }
  }
  return null;
}

// A key in the environment would be used instead of the subscription, and a base address would send the prompt
// elsewhere, so neither reaches the tool. The tools are Node scripts: Node's own folder goes on the PATH.
const STRIP = new Set(['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GEMINI_BASE_URL',
  'GOOGLE_GENAI_USE_VERTEXAI', 'XAI_API_KEY', 'GEMINI_SYSTEM_MD', 'GEMINI_CLI_SYSTEM_SETTINGS_PATH']);
function childEnv(bin, more = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !STRIP.has(k)));
  env.PATH = [dirname(bin), dirname(process.execPath), env.PATH].filter(Boolean).join(delimiter);
  env.NO_COLOR = '1';
  return { ...env, ...more };
}

export class PlanError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

const LIMIT = /usage limit|rate limit|quota|resource[_ ]exhausted|too many requests|\b429\b|limit (?:reached|exceeded)/i;
const SIGNIN = /not logged in|log ?in required|please (?:log|sign) ?in|unauthori[sz]ed|\b401\b|invalid auth|auth method|authenticat|token (?:has )?expired|refresh token|credentials/i;
function classify(plan, text) {
  const said = scrub(text).replace(/\s+/g, ' ').trim().slice(0, 160);
  const tail = said ? ` (${plan.tool}: ${said})` : '';
  if (LIMIT.test(text)) return new PlanError('limit', `${plan.name} usage limit reached${tail}`);
  if (SIGNIN.test(text)) return new PlanError('signin', `Not signed in to ${plan.tool} with ${plan.name}: run ${plan.login} in Terminal${tail}`);
  return new PlanError('failed', `${plan.tool} failed${said ? `: ${said}` : ''}`);
}

function runTool(bin, args, { input = '', cwd, env, timeout = 10 * 60_000, spawn: go = spawn }) {
  return new Promise((resolve, reject) => {
    let p;
    try {
      p = go(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(e);
      return;
    }
    let out = '';
    let err = '';
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; p.kill('SIGTERM'); }, timeout);
    p.stdout.on('data', (d) => { if (out.length < 8e6) out += d; });
    p.stderr.on('data', (d) => { if (err.length < 1e6) err += d; });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err, timedOut }); });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

const shape = (schema) => `Answer with one JSON object and nothing else, with no code fence. It must fit this JSON Schema:\n${JSON.stringify(schema)}`;

function parse(plan, text) {
  let output;
  try {
    output = jsonOf(text);
  } catch {
    const s = String(text ?? '');
    try {
      output = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    } catch {
      throw new PlanError('failed', `${plan.tool} answered with something that is not JSON: ${scrub(s).slice(0, 120)}`);
    }
  }
  if (!output || typeof output !== 'object') throw new PlanError('failed', `${plan.tool} gave no usable answer`);
  return output;
}

// ---- Codex (ChatGPT)

// Every feature that adds a tool, off. Codex stops at an unknown feature name, which then reads as a failed call and
// Claude does the job.
export const CODEX_OFF = ['shell_tool', 'unified_exec', 'multi_agent', 'sleep_tool', 'view_image', 'image_generation', 'apps', 'plugins',
  'tool_suggest', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'goals', 'hooks'];
export const codexArgs = ({ model, work, schemaFile, answerFile }) => ['exec', '-m', model, '-s', 'read-only', '-C', work,
  '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--no-subagents',
  '-c', 'web_search=disabled', '-c', 'approval_policy=never', ...CODEX_OFF.flatMap((f) => ['--disable', f]),
  ...(schemaFile ? ['--output-schema', schemaFile] : []), '-o', answerFile, '--color', 'never', '--json', '-'];

async function viaCodex({ plan, bin, model, schema, system, prompt, dir, work, env, go, timeout }) {
  // Codex holds the answer to a schema only in strict mode; a schema that is not strict-ready goes in the prompt.
  const strict = strictOk(schema);
  const schemaFile = strict ? join(dir, 'schema.json') : null;
  if (schemaFile) writeFileSync(schemaFile, JSON.stringify(schema));
  const answerFile = join(dir, 'answer.txt');
  const input = [system, prompt, strict ? '' : shape(schema)].filter(Boolean).join('\n\n');
  const r = await runTool(bin, codexArgs({ model, work, schemaFile, answerFile }), { input, cwd: work, env, spawn: go, timeout });
  if (r.timedOut) throw new PlanError('failed', `${plan.tool} did not answer in 10 minutes`);
  const events = r.out.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  let text = '';
  try { text = readFileSync(answerFile, 'utf8'); } catch { text = ''; }
  if (!text.trim()) text = events.filter((e) => e?.type === 'item.completed' && e.item?.type === 'agent_message').map((e) => e.item.text).at(-1) || '';
  if (r.code !== 0 || !text.trim()) {
    const said = events.filter((e) => e?.type === 'error' || e?.type === 'turn.failed').map((e) => e.message || e.error?.message || '').join(' ');
    throw classify(plan, `${said} ${r.err}`);
  }
  const usage = { input: 0, output: 0 };
  for (const e of events) {
    if (e?.type !== 'turn.completed') continue;
    usage.input += Number(e.usage?.input_tokens) || 0;
    usage.output += Number(e.usage?.output_tokens) || 0;
  }
  return { output: parse(plan, text), usage, cost: null };
}

// ---- Gemini CLI (Google AI)

// An admin policy outranks the person's own: every tool and every MCP tool is denied, and a denied tool is never shown
// to the model.
export const GEMINI_POLICY = '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n\n[[rule]]\ntoolName = "*"\nmcpName = "*"\ndecision = "deny"\npriority = 999\n';
export const geminiArgs = ({ model, policyFile }) => ['--skip-trust', '--admin-policy', policyFile, '-e', 'none',
  '--allowed-mcp-server-names', 'none', '-m', model, '-o', 'json', '-p', 'Answer now, with the JSON object only.'];

async function viaGemini({ plan, bin, model, schema, system, prompt, dir, work, env, go, timeout }) {
  const policyFile = join(dir, 'no-tools.toml');
  writeFileSync(policyFile, GEMINI_POLICY);
  // Marshal's instructions replace Gemini CLI's own coding prompt.
  const systemFile = join(dir, 'system.md');
  writeFileSync(systemFile, [system, shape(schema)].filter(Boolean).join('\n\n'));
  const r = await runTool(bin, geminiArgs({ model, policyFile }), { input: prompt, cwd: work, env: { ...env, GEMINI_SYSTEM_MD: systemFile }, spawn: go, timeout });
  if (r.timedOut) throw new PlanError('failed', `${plan.tool} did not answer in 10 minutes`);
  let j = null;
  try { j = JSON.parse(r.out.slice(r.out.indexOf('{'))); } catch { j = null; }
  if (r.code !== 0 || !j || j.error || typeof j.response !== 'string') throw classify(plan, `${j?.error?.message || ''} ${r.err}`);
  const usage = { input: 0, output: 0 };
  for (const m of Object.values(j.stats?.models || {})) {
    usage.input += Number(m?.tokens?.prompt ?? m?.tokens?.input) || 0;
    usage.output += Number(m?.tokens?.candidates) || 0;
  }
  return { output: parse(plan, j.response), usage, cost: null };
}

const RUN = { chatgpt: viaCodex, googleai: viaGemini };

// One answer on a subscription. `job` is who asks (planner, mail, career or quick): a job the tool may not do is
// refused here too, whatever the settings say. Errors say what happened (not installed, not signed in, a usage limit),
// and the caller then has Claude do the job.
export async function askPlan({ provider, model, schema, system, prompt, job }, { path = searchPath(), spawn: go = spawn, env: more = {}, timeout } = {}) {
  const plan = PLANS[provider];
  if (!plan) throw new Error(`No such subscription: ${provider}`);
  if (!planCan(provider, job) || !RUN[provider]) throw new PlanError('not-allowed', planWhyNot(provider, job) || `${plan.name} sign-in is not offered`);
  if (!MODEL.test(String(model || ''))) throw new PlanError('failed', `Not a model id: ${String(model).slice(0, 40)}`);
  const bin = findBin(plan.bin, path);
  if (!bin) throw new PlanError('missing', `${plan.tool} is not installed: ${plan.install}, then ${plan.login}`);
  const dir = mkdtempSync(join(tmpdir(), 'marshal-ask-'));
  const work = join(dir, 'work');
  mkdirSync(work);
  try {
    return await RUN[provider]({ plan, bin, model, schema, system, prompt, dir, work, env: childEnv(bin, more), go, timeout });
  } catch (e) {
    if (e?.code === 'ENOENT') throw new PlanError('missing', `${plan.tool} is not installed: ${plan.install}, then ${plan.login}`);
    throw e;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Installed, and signed in with the subscription. Codex says so itself; for the others, only whether their sign-in file
// is there is looked at, never what is in it.
export function planStatus({ path = searchPath(), home = homedir(), run = spawnSync } = {}) {
  return Object.entries(PLANS).map(([id, p]) => {
    const bin = findBin(p.bin, path);
    let signedIn = false;
    let note = '';
    if (bin && id === 'chatgpt') {
      const r = run(bin, ['login', 'status'], { encoding: 'utf8', timeout: 15_000, env: childEnv(bin), stdio: ['ignore', 'pipe', 'pipe'] });
      const said = `${r?.stdout || ''} ${r?.stderr || ''}`;
      signedIn = r?.status === 0 && /chatgpt/i.test(said);
      if (r?.status === 0 && !signedIn) note = 'signed in with an API key, not ChatGPT';
    } else if (bin && p.signInFile) {
      signedIn = existsSync(join(home, ...p.signInFile));
    }
    return { id, company: p.company, name: p.name, tool: p.tool, installed: Boolean(bin), signedIn, ...(note ? { note } : {}),
      install: p.install, login: p.login, jobs: [...p.jobs], offered: p.jobs.length > 0, ...(p.why ? { why: p.why } : {}) };
  });
}

// The models a subscription offers, from the tool's own list (no model call).
export function planModels(id, { path = searchPath(), run = spawnSync } = {}) {
  const p = PLANS[id];
  if (!p) throw new Error(`No such subscription: ${id}`);
  if (!p.jobs.length || !RUN[id]) throw new Error(p.why || `${p.name} sign-in is not offered`);
  const bin = findBin(p.bin, path);
  if (!bin) throw new Error(`${p.tool} is not installed: ${p.install}`);
  const r = run(bin, id === 'chatgpt' ? ['debug', 'models'] : ['models', '-o', 'json'],
    { encoding: 'utf8', timeout: 60_000, cwd: tmpdir(), env: childEnv(bin), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32e6 });
  let j;
  try {
    const out = String(r?.stdout || '');
    j = JSON.parse(out.slice(Math.max(0, Math.min(...['{', '['].map((c) => out.indexOf(c)).filter((i) => i >= 0)))));
  } catch {
    throw new Error(`${p.tool} did not list its models`);
  }
  const ids = id === 'chatgpt'
    ? (Array.isArray(j?.models) ? j.models : []).filter((m) => m?.visibility !== 'hide').map((m) => m?.slug)
    : (Array.isArray(j) ? j : Array.isArray(j?.models) ? j.models : []).map((m) => m?.id || m?.modelId).filter((m) => m !== 'auto');
  return [...new Set(ids.map((m) => String(m || '')).filter((m) => m && MODEL.test(m)))];
}
