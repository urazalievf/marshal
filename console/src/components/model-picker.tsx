import * as React from 'react';
import { Info } from 'lucide-react';
import { api, usePoll, type Provider, type Subscription, type Providers } from '@/lib/api';
import { COMPANIES, modelId, modelKey, PROVIDER_LABEL } from '@/lib/models';
import { Select } from '@/components/ui/field';
import { Input } from '@/components/ui/textarea';
import { Tip } from '@/components/ui/tooltip';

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

const JOB_LABEL: Record<string, string> = { planner: 'the Planner', mail: 'Mail', career: 'Career', quick: 'quick jobs' };

// Why a subscription cannot be picked for this job right now; empty when it can.
export function planBlock(p: Subscription, job: string) {
  if (!p.offered) return 'not offered yet';
  if (!p.jobs.includes(job)) return `not for ${JOB_LABEL[job] || job}`;
  if (!p.installed) return 'not installed';
  if (!p.signedIn) return 'not signed in';
  return '';
}

// Pick a model in two steps: whose, then which. "Whose" is Claude, or a company: its API key or its subscription (the
// company's own tool, signed in in Terminal), each saying whether it is set up. A subscription that cannot do this job
// without tools is shown, turned off, with the reason beside the picker. A model box takes any id and suggests the ones
// listed, so OpenRouter's few hundred stay searchable.
export function ModelPicker({ value, claude, providers, plans = [], job, label, onChange }: {
  value: string; claude: { value: string; label: string }[]; providers: Provider[]; plans?: Subscription[]; job: string; label: string; onChange: (v: string) => void;
}) {
  const current = modelKey(value);
  const onProvider = providers.some((p) => p.id === current) || plans.some((p) => p.id === current) ? current : 'claude';
  const [who, setWho] = React.useState(onProvider);
  React.useEffect(() => setWho(onProvider), [onProvider]);
  const [draft, setDraft] = React.useState(modelId(value));
  React.useEffect(() => setDraft(modelId(value)), [value]);
  const models = useModels(who === 'claude' ? null : who);
  const listId = React.useId();
  const commit = (m: string) => { const t = m.trim(); if (t && `${who}:${t}` !== value) onChange(`${who}:${t}`); };
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Select aria-label={`${label}: whose model`} className="w-[208px]" value={who} onChange={(e) => {
        const next = e.target.value;
        setWho(next);
        if (next === 'claude') { if (onProvider !== 'claude') onChange(claude[0].value); setDraft(''); }
        else setDraft('');
      }}>
        <option value="claude">Claude</option>
        {COMPANIES.map(({ company, key, plan }) => {
          const k = providers.find((p) => p.id === key);
          const s = plans.find((p) => p.id === plan);
          if (!k && !s) return null;
          const block = s ? planBlock(s, job) : '';
          return (
            <optgroup key={company} label={company}>
              {k && <option value={k.id} disabled={!k.connected && current !== k.id}>{PROVIDER_LABEL[k.id] || k.name}, API key{k.connected ? '' : ': none yet'}</option>}
              {s && <option value={s.id} disabled={Boolean(block) && current !== s.id}>{s.name} sign-in, subscription{block ? `: ${block}` : ''}</option>}
            </optgroup>
          );
        })}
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
      {(() => {
        const why = plans.filter((p) => p.why && !p.jobs.includes(job));
        if (!why.length) return null;
        return (
          <Tip label={<span className="block space-y-1">{why.map((p) => <span key={p.id} className="block">{p.name} sign-in: {p.why}.</span>)}</span>}>
            <button type="button" aria-label={`Why some sign-ins are not offered for ${JOB_LABEL[job] || job}`} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
              <Info className="size-3.5" />
            </button>
          </Tip>
        );
      })()}
    </div>
  );
}
