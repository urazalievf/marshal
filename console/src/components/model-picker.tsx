import * as React from 'react';
import { api, usePoll, type Provider, type Providers } from '@/lib/api';
import { modelId, modelKey, PROVIDER_LABEL } from '@/lib/models';
import { Select } from '@/components/ui/field';
import { Input } from '@/components/ui/textarea';

// The model lists each provider offers, asked for once per visit (the server keeps them an hour).
const lists = new Map<string, Promise<string[]>>();
export function providerModels(id: string, fresh = false): Promise<string[]> {
  if (fresh || !lists.has(id)) {
    lists.set(id, api.post<{ ok: boolean; models?: string[]; error?: string }>('/api/providers/models', { provider: id })
      .then((r) => { if (!r.ok) throw new Error(r.error || 'No answer'); return r.models || []; })
      .catch((e) => { lists.delete(id); throw e; }));
  }
  return lists.get(id)!;
}

export const useProviders = () => usePoll<Providers>('/api/providers', 60_000);

function useModels(id: string | null) {
  const [models, setModels] = React.useState<string[]>([]);
  React.useEffect(() => {
    if (!id) return undefined;
    let live = true;
    providerModels(id).then((m) => live && setModels(m)).catch(() => live && setModels([]));
    return () => { live = false; };
  }, [id]);
  return models;
}

// Pick a model in two steps: whose (Claude, or a provider with a key), then which. A provider's model box takes any id
// and suggests the ones the provider lists, so OpenRouter's few hundred stay searchable.
export function ModelPicker({ value, claude, providers, label, onChange }: {
  value: string; claude: { value: string; label: string }[]; providers: Provider[]; label: string; onChange: (v: string) => void;
}) {
  const current = modelKey(value);
  const onProvider = providers.some((p) => p.id === current) ? current : 'claude';
  const [who, setWho] = React.useState(onProvider);
  React.useEffect(() => setWho(onProvider), [onProvider]);
  const [draft, setDraft] = React.useState(modelId(value));
  React.useEffect(() => setDraft(modelId(value)), [value]);
  const models = useModels(who === 'claude' ? null : who);
  const listId = React.useId();
  const commit = (m: string) => { const t = m.trim(); if (t && `${who}:${t}` !== value) onChange(`${who}:${t}`); };
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Select aria-label={`${label}: whose model`} className="w-[118px]" value={who} onChange={(e) => {
        const next = e.target.value;
        setWho(next);
        if (next === 'claude') { if (onProvider !== 'claude') onChange(claude[0].value); setDraft(''); }
        else setDraft('');
      }}>
        <option value="claude">Claude</option>
        {providers.map((p) => <option key={p.id} value={p.id} disabled={!p.connected}>{PROVIDER_LABEL[p.id] || p.name}{p.connected ? '' : ', no key'}</option>)}
      </Select>
      {who === 'claude' ? (
        <Select aria-label={label} value={onProvider === 'claude' ? value : claude[0].value} onChange={(e) => onChange(e.target.value)}>
          {claude.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      ) : (
        <>
          <Input aria-label={`${label}: model id`} list={listId} value={draft} placeholder={models.length ? `Pick or type one of ${models.length}` : 'Model id'}
            className="h-8 w-[210px] text-[13px]" onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(modelId(value)); }} />
          <datalist id={listId}>{models.map((m) => <option key={m} value={m} />)}</datalist>
        </>
      )}
    </div>
  );
}
