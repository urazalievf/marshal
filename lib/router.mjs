import { paths } from './paths.mjs';
import { readJson } from './store.mjs';
import { oldKeychain } from './legacy.mjs';
import { parseChoice } from './providers.mjs';

// Repo defaults, plus per-machine choices (sign-in per tier, local model) from MARSHAL_HOME/config.json.
export function loadModels(file = paths().models) {
  const m = readJson(file, null);
  if (!m) throw new Error(`cannot read ${file}`);
  const mine = readJson(paths().config, {});
  return {
    ...m,
    kinds: { ...m.kinds, ...(mine.kinds || {}) },
    weeklyRunCaps: { ...m.weeklyRunCaps, ...(mine.caps || {}) },
    dailyAutoCaps: { ...m.dailyAutoCaps, ...(mine.autoCaps || {}) },
    maxParallelRuns: mine.maxParallelRuns || m.maxParallelRuns,
    local: { ...m.local, ...(mine.local || {}) },
    // Quick jobs: 'auto' (the local model when it is on, else Haiku), 'haiku', or a provider model ("gemini:<model>").
    cheap: typeof mine.cheap === 'string' ? mine.cheap : 'auto',
    auth: {
      ...m.auth,
      ...(mine.auth || {}),
      byTier: { ...m.auth.byTier, ...(mine.auth?.byTier || {}) },
    },
  };
}

// Subscription login needs nothing. API sign-in reads the key from the macOS Keychain at run time,
// through apiKeyHelper, so the key never sits in a file, an argument or the environment.
export function authArgs(tier, config) {
  if (config.auth?.byTier?.[tier] !== 'api') return [];
  const svc = config.auth.apiKeychainService;
  const read = (s) => `security find-generic-password -s ${s} -w`;
  const old = oldKeychain(svc);
  return ['--settings', JSON.stringify({ apiKeyHelper: old ? `${read(svc)} 2>/dev/null || ${read(old)}` : read(svc) })];
}

// Picks the model for a kind of task. "cheap" work runs on the local model when it is on and
// answering, else Haiku. Fable work drops to Opus once the weekly Fable run cap is reached, except the kinds in
// atFableCap (reviews and PR checks), which drop to Sonnet to spare the week's usage.
// Only Marshal's own text calls pass providers: true (inbox sorting). A project run is a Claude Code session, so it never
// gets another company's model, whatever the quick-jobs setting says.
export function pickModel(kind, { weekRuns, config, localUp, providers = false }) {
  const route = config.kinds[kind];
  if (!route) throw new Error(`unknown kind: ${kind}`);
  if (route === 'cheap') {
    if (providers && parseChoice(config.cheap)) return { tier: 'provider', model: config.cheap, fallback: config.models.haiku };
    if (config.cheap !== 'haiku' && config.local?.enabled && config.local.model && localUp) {
      return { tier: 'local', model: config.local.model, fallback: null };
    }
    return { tier: 'haiku', model: config.models.haiku, fallback: null };
  }
  if (route === 'fable' && (weekRuns?.fable ?? 0) < config.weeklyRunCaps.fable) {
    return { tier: 'fable', model: config.models.fable, fallback: config.models.opus };
  }
  const after = route === 'fable' ? config.atFableCap?.[kind] : null;
  if (after && config.models[after]) return { tier: after, model: config.models[after], fallback: null };
  return { tier: 'opus', model: config.models.opus, fallback: null };
}
