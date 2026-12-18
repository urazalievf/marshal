import * as React from 'react';
import { Check, Copy, FileUp, MessageSquare, RefreshCw, Sheet as SheetIcon, Wallet } from 'lucide-react';
import { api, type Money, type MoneyImport } from '@/lib/api';
import { canAct, isOwner, useMe } from '@/lib/me';
import { navigate } from '@/lib/router';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { act, Section } from '@/components/common';
import { cn } from '@/lib/utils';
import { ago, isFile } from './shared';


const META: Record<string, { label: string; icon: React.ReactNode; hue: number; blurb: string }> = {
  claude: { label: 'Claude app', icon: <MessageSquare className="size-4" />, hue: 24, blurb: 'Personal Finance in the Claude app reads your banks, then sends accounts, balances, transactions and holdings here.' },
  copilot: { label: 'Copilot Money', icon: <Wallet className="size-4" />, hue: 262, blurb: 'Read by a small model on its schedule: balances, the last 10 days of transactions, budgets and bills.' },
  file: { label: 'Files', icon: <SheetIcon className="size-4" />, hue: 150, blurb: 'Exports from other apps and banks. What you import stays, whatever you turn on or off later, and a newer file updates rows instead of doubling them.' },
};

export function copyPrompt(money: Money) {
  return act(navigator.clipboard.writeText(money.prompt || '').then(() => ({ ok: true })), 'Copied. Paste it in a Claude chat with Personal Finance on');
}

// A file from any tool: Marshal works out the format from its columns.
export function FileDrop({ refresh, compact = false }: { refresh: () => void; compact?: boolean }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const [last, setLast] = React.useState<(MoneyImport & { name: string }) | null>(null);
  const [busy, setBusy] = React.useState(false);
  const read = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    const text = await f.text();
    const r = await act(api.post<MoneyImport>('/api/money/import', { text, name: f.name }), (x) => `Imported ${x.added} new transaction${x.added === 1 ? '' : 's'}`, refresh);
    setBusy(false);
    if (r) setLast({ ...r, name: f.name });
    if (input.current) input.current.value = '';
  };
  return (
    <div>
      <input ref={input} type="file" accept=".csv,.tsv,.txt,.ofx,.qfx,.qbo,text/csv" className="hidden" onChange={(e) => read(e.target.files?.[0])} />
      <button type="button" disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); read(e.dataTransfer.files?.[0]); }}
        className={cn('flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 text-center transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          compact ? 'py-4' : 'py-7', over && 'border-primary bg-primary/5')}>
        <FileUp className="size-5 text-muted-foreground" />
        <span className="text-[13px] font-medium">{busy ? 'Reading…' : 'Drop a file here, or choose one'}</span>
        <span className="text-[11.5px] text-muted-foreground">CSV, OFX or QFX from Monarch, YNAB, Credit Karma, Mint, Copilot, your bank, or a spreadsheet</span>
      </button>
      {last && (
        <div className="mt-2 flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[12px]">
          <Check className="mt-0.5 size-3.5 shrink-0 text-ok" />
          <span><span className="font-medium">{last.name}</span> read as {last.format}: {last.added} new, {last.updated} updated
            {last.merged ? `, ${last.merged} already here from another source` : ''}{last.skipped ? `, ${last.skipped} skipped (over 3 years old or unreadable)` : ''}, {last.accounts} account{last.accounts === 1 ? '' : 's'}.</span>
        </div>
      )}
    </div>
  );
}

function Mark({ id }: { id: string }) {
  const m = META[id];
  return <span className="pmark grid size-9 shrink-0 place-items-center rounded-[9px]" style={{ ['--h' as string]: m?.hue ?? 215 }}>{m?.icon ?? <Wallet className="size-4" />}</span>;
}

function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="space-y-2 text-[12.5px] leading-[1.55] [counter-reset:step] [&>li]:relative [&>li]:pl-7 [&>li]:[counter-increment:step] [&>li]:before:absolute [&>li]:before:top-0 [&>li]:before:left-0 [&>li]:before:grid [&>li]:before:size-5 [&>li]:before:place-items-center [&>li]:before:rounded-full [&>li]:before:bg-muted [&>li]:before:text-[10.5px] [&>li]:before:font-semibold [&>li]:before:content-[counter(step)]">{children}</ol>;
}

export function Sources({ money, refresh }: { money: Money; refresh: () => void }) {
  const me = useMe();
  const can = canAct(me, 'money');
  const owner = isOwner(me);
  const all = money.sources ?? [];
  const sync = all.filter((s) => !isFile(s.id));
  const files = all.filter((s) => isFile(s.id));
  const on = sync.filter((s) => s.on).map((s) => s.id);
  const toggle = (id: string, v: boolean) => {
    const next = v ? [...new Set([...on, id])] : on.filter((x) => x !== id);
    return act(api.post('/api/settings', { key: 'money.sources', value: next }), v ? `${META[id]?.label ?? id} is on` : `${META[id]?.label ?? id} is off. What it already sent stays`, refresh);
  };
  const both = on.includes('claude') && on.includes('copilot');
  const lastFile = files.map((f) => f.lastSync).filter(Boolean).sort().at(-1) ?? null;
  return (
    <div className="space-y-6">
      <p className="max-w-[720px] text-[13px] leading-[1.6] text-muted-foreground">
        Marshal keeps one ledger. Turn on as many sources as you like: when two of them send the same account, Marshal matches it by bank and the last four digits,
        and keeps each transaction once. Turning a source off stops new data from it; what it already sent stays.
      </p>

      <div className="grid gap-4 lg:grid-cols-3">
        {sync.map((s) => {
          const m = META[s.id];
          return (
            <section key={s.id} className="surface flex flex-col px-5 py-4">
              <div className="flex items-start gap-3">
                <Mark id={s.id} />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold">{m?.label ?? s.label}</div>
                  <div className="text-[11.5px] text-muted-foreground">
                    {s.on ? (s.lastSync ? `Synced ${ago(s.lastSync)}` : 'Waiting for the first sync') : s.lastSync ? `Off · last synced ${ago(s.lastSync)}` : 'Off'}
                    {s.accounts ? ` · ${s.accounts} account${s.accounts === 1 ? '' : 's'}` : ''}
                  </div>
                </div>
                <Switch checked={s.on} disabled={!owner} aria-label={`Use ${m?.label ?? s.label}`} onCheckedChange={(v) => toggle(s.id, v)} />
              </div>
              <p className="mt-3 text-[12.5px] leading-[1.55] text-muted-foreground">{m?.blurb ?? s.how}</p>
              <div className="mt-auto pt-4">
                {s.id === 'claude' && s.on && can && (
                  <div className="space-y-3">
                    <Steps>
                      <li>Once per Mac, run <code className="rounded bg-muted px-1 py-0.5 text-[11.5px]">marshal money connect</code> in Terminal, then reopen the Claude app.</li>
                      <li>In a Claude chat with Personal Finance on, say <span className="font-medium text-foreground">Sync my money to Marshal</span>, or paste the prompt. Put it in a Claude Project's instructions and each sync is one message.</li>
                    </Steps>
                    <Button size="sm" variant="secondary" className="w-full" onClick={() => copyPrompt(money)}><Copy /> Copy prompt</Button>
                  </div>
                )}
                {s.id === 'copilot' && s.on && can && (
                  <Button size="sm" variant="secondary" className="w-full" disabled={money.running} onClick={() => act(api.post('/api/money/refresh'), 'Reading Copilot Money', refresh)}>
                    <RefreshCw className={money.running ? 'animate-spin' : ''} /> {money.running ? 'Reading…' : 'Sync now'}
                  </Button>
                )}
              </div>
            </section>
          );
        })}
        <section className="surface flex flex-col px-5 py-4">
          <div className="flex items-start gap-3">
            <Mark id="file" />
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-semibold">Files</div>
              <div className="text-[11.5px] text-muted-foreground">{lastFile ? `Last import ${ago(lastFile)}` : 'Nothing imported yet'}</div>
            </div>
          </div>
          <p className="mt-3 text-[12.5px] leading-[1.55] text-muted-foreground">{META.file.blurb}</p>
          {files.length > 0 && (
            <div className="mt-3 divide-y rounded-lg border">
              {files.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-3 px-3 py-1.5 text-[12px]">
                  <span className="truncate font-medium">{f.label}</span>
                  <span className="shrink-0 text-muted-foreground">{f.accounts} account{f.accounts === 1 ? '' : 's'}{f.lastSync ? ` · ${ago(f.lastSync)}` : ''}</span>
                </div>
              ))}
            </div>
          )}
          {can && <div className="mt-auto pt-4"><FileDrop refresh={refresh} compact /></div>}
        </section>
      </div>

      <Section title="Moving off Copilot Money">
        <div className="surface grid gap-6 px-5 py-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Steps>
            <li className={cn(on.includes('claude') && 'text-muted-foreground')}>
              <span className="font-medium text-foreground">Turn on the Claude app now and keep Copilot on.</span> Both run side by side; matching accounts are joined, so nothing counts twice.
              {on.includes('claude') && <span className="ml-1 text-ok">Done.</span>}
            </li>
            <li>
              <span className="font-medium text-foreground">Check Accounts after the first sync.</span> Each account should list both sources. If one shows up twice, open it and use Merge.{' '}
              <button className="underline underline-offset-2" onClick={() => navigate('/money/accounts')}>Open Accounts</button>
            </li>
            <li><span className="font-medium text-foreground">Before you cancel, export from Copilot</span> (Settings, then Export transactions) and drop the file in Files. That keeps your full history, not just the months Personal Finance can see.</li>
            <li className={cn(!on.includes('copilot') && 'text-muted-foreground')}><span className="font-medium text-foreground">Turn Copilot off here, then cancel it.</span> Budgets, rules and history stay in Marshal.</li>
          </Steps>
          <div className="space-y-2 rounded-lg bg-muted/40 px-4 py-3 text-[12.5px] leading-[1.55]">
            <div className="font-medium">Coming from another app?</div>
            <p className="text-muted-foreground">Export transactions as a CSV from Monarch, YNAB, Credit Karma (Mint), Empower, Tiller or your own spreadsheet, or download OFX/QFX from your bank, and drop it in Files. Marshal reads the columns and joins accounts it already knows.</p>
            {both && <p className="text-muted-foreground">Right now both Claude app and Copilot are on: that's the safe way to switch.</p>}
          </div>
        </div>
      </Section>
    </div>
  );
}
