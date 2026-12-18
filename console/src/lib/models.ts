// One color and one name per model, the same in chips, the map and every graph. Claude's tiers first, then the local
// model, then the other providers. A provider model is saved as "<provider>:<model id>"; it takes its provider's color.
// A subscription ("chatgpt:<model>", through the company's own tool) takes its company's color.
export type Series = { key: string; label: string; color: string };

export const PROVIDER_LABEL: Record<string, string> = {
  gemini: 'Gemini', xai: 'Grok', openai: 'OpenAI', openrouter: 'OpenRouter', chatgpt: 'ChatGPT', googleai: 'Google AI', supergrok: 'SuperGrok',
};
// The subscriptions: their calls are covered by the plan, so they have no cost.
export const SUBSCRIPTIONS = new Set(['chatgpt', 'googleai', 'supergrok']);
// The companies, in the order the model picker and Settings show them, each with its key and its subscription.
export const COMPANIES: { company: string; key: string; plan?: string }[] = [
  { company: 'Google', key: 'gemini', plan: 'googleai' }, { company: 'OpenAI', key: 'openai', plan: 'chatgpt' },
  { company: 'xAI', key: 'xai', plan: 'supergrok' }, { company: 'OpenRouter', key: 'openrouter' },
];

export const MODEL_SERIES: Series[] = [
  { key: 'opus', label: 'Opus', color: 'var(--series-1)' }, { key: 'fable', label: 'Fable', color: 'var(--series-2)' },
  { key: 'sonnet', label: 'Sonnet', color: 'var(--series-3)' }, { key: 'haiku', label: 'Haiku', color: 'var(--series-4)' },
  { key: 'local', label: 'Local', color: 'var(--series-5)' },
  { key: 'gemini', label: 'Gemini', color: 'var(--series-6)' }, { key: 'xai', label: 'Grok', color: 'var(--series-7)' },
  { key: 'openai', label: 'OpenAI', color: 'var(--series-8)' }, { key: 'openrouter', label: 'OpenRouter', color: 'var(--series-9)' },
  { key: 'googleai', label: 'Google AI', color: 'var(--series-6)' }, { key: 'chatgpt', label: 'ChatGPT', color: 'var(--series-8)' },
  { key: 'supergrok', label: 'SuperGrok', color: 'var(--series-7)' },
];

export const modelKey = (m?: string | null) => (!m ? '' : m.includes(':') ? m.slice(0, m.indexOf(':')) : m);
export const modelColor = (m?: string | null) => MODEL_SERIES.find((s) => s.key === modelKey(m))?.color || 'var(--muted-foreground)';
export const modelLabel = (m?: string | null) => {
  const k = modelKey(m);
  return MODEL_SERIES.find((s) => s.key === k)?.label || (k ? k[0].toUpperCase() + k.slice(1) : '');
};
// The model id alone, for a provider choice: "gemini:gemini-2.5-flash" -> "gemini-2.5-flash".
export const modelId = (m?: string | null) => (m && m.includes(':') ? m.slice(m.indexOf(':') + 1) : '');
