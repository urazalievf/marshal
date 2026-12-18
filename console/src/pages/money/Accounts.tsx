import * as React from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronRight, GitMerge, Landmark, LineChart, Split } from 'lucide-react';
import { api, type LedgerAccount, type Money, type MoneyKind } from '@/lib/api';
import { canAct, useMe } from '@/lib/me';
import { navigate } from '@/lib/router';
import { Button } from '@/components/ui/button';
import { CommitInput, Select } from '@/components/ui/field';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { act, Empty, Section } from '@/components/common';
import { cn } from '@/lib/utils';
import { AreaTrend, Spark } from './charts';
import { ago, InstitutionMark, KIND_LABEL, KIND_ORDER, Meter, sourceLabel, StatCard, usd } from './shared';

// An account seen only in transactions has no balance yet; it counts as nothing in the totals.
const bal = (a: LedgerAccount) => a.balance ?? 0;
const Balance = ({ a, cents = true }: { a: LedgerAccount; cents?: boolean }) => (a.balance == null ? <span className="text-[12.5px] font-normal text-muted-foreground">No balance</span> : <>{usd(a.balance, cents)}</>);

// The sum of several accounts' daily balances, for a group's trend.
export function sumTrends(list: LedgerAccount[]) {
  const by = new Map<string, number>();
  for (const a of list) for (const p of a.trend ?? []) by.set(p.day, (by.get(p.day) ?? 0) + p.balance);
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, value }));
}

function AccountSheet({ a, money, onClose, refresh }: { a: LedgerAccount | null; money: Money; onClose: () => void; refresh: () => void }) {
  const me = useMe();
  const can = canAct(me, 'money');
  const [target, setTarget] = React.useState('');
  const [sure, setSure] = React.useState(false);
  React.useEffect(() => { setTarget(''); setSure(false); }, [a?.id]);
  if (!a) return null;
  const others = (money.accounts ?? []).filter((x) => x.id !== a.id);
  const post = (change: Record<string, unknown>, ok: string, close = false) => act(api.post('/api/money/account', { id: a.id, ...change }), ok, () => { refresh(); if (close) onClose(); });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={`${a.name}${a.mask ? ` ••${a.mask}` : ''}`} description={[a.institution, KIND_LABEL[a.kind], `updated ${ago(a.updatedAt)}`].filter(Boolean).join(' · ')}>
        <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <div>
            <div className="amount text-[28px] font-semibold tracking-tight tabular-nums"><Balance a={a} /></div>
            {a.limit ? <div className="text-[12px] text-muted-foreground"><span className="amount">{usd(Math.abs(bal(a)))}</span> used of <span className="amount">{usd(a.limit)}</span></div> : null}
            <div className="mt-3"><AreaTrend points={(a.trend ?? []).map((p) => ({ day: p.day, value: p.balance }))} height={150} id={`acct-${a.id}`} /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5"><span className="text-[12px] font-medium">Name</span>
              <CommitInput value={a.name} disabled={!can} onCommit={(v) => v.trim() && post({ name: v.trim() }, 'Renamed')} /></label>
            <label className="space-y-1.5"><span className="text-[12px] font-medium">Type</span>
              <Select value={a.kind} disabled={!can} onChange={(e) => post({ kind: e.target.value as MoneyKind }, 'Type changed')}>
                {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </Select></label>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5">
            <div><div className="text-[13px] font-medium">Hide this account</div><div className="text-[11.5px] text-muted-foreground">Leaves it out of net worth and the lists. Its transactions still count.</div></div>
            <Switch checked={Boolean(a.hidden)} disabled={!can} onCheckedChange={(v) => post({ hidden: v }, v ? 'Hidden' : 'Shown')} />
          </div>

          <div className="space-y-2">
            <h4 className="text-[13px] font-semibold">Where it comes from</h4>
            <div className="divide-y rounded-lg border">
              {(a.sources ?? []).map((s) => (
                <div key={s} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                  <span>{sourceLabel(s)}</span>
                  {can && (a.sources?.length ?? 0) > 1 && <Button size="xs" variant="ghost" onClick={() => post({ split: { source: s } }, `The ${sourceLabel(s)} copy is its own account again`, true)}><Split /> Separate</Button>}
                </div>
              ))}
              {!(a.sources ?? []).length && <div className="px-3 py-2 text-[12.5px] text-muted-foreground">Imported</div>}
            </div>
            <p className="text-[11.5px] text-muted-foreground">When two sources send the same account, Marshal matches them by bank and last four digits, and keeps each transaction once.</p>
          </div>

          {can && others.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[13px] font-semibold">Same account twice?</h4>
              <p className="text-[12px] text-muted-foreground">Fold another account into this one. Its transactions and history move here; duplicates are kept once.</p>
              <div className="flex gap-2">
                <Select value={target} onChange={(e) => { setTarget(e.target.value); setSure(false); }} className="flex-1" aria-label="Account to fold in">
                  <option value="">Pick an account</option>
                  {others.map((x) => <option key={x.id} value={x.id}>{x.name}{x.mask ? ` ••${x.mask}` : ''} · {(x.sources ?? []).map(sourceLabel).join(', ') || 'Imported'}</option>)}
                </Select>
                <Button size="sm" variant={sure ? 'destructive' : 'secondary'} disabled={!target}
                  onClick={() => (sure ? post({ merge: target }, 'Merged') : setSure(true))}><GitMerge /> {sure ? 'Merge now' : 'Merge'}</Button>
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function AccountRows({ list, onOpen }: { list: LedgerAccount[]; onOpen: (a: LedgerAccount) => void }) {
  return (
    <div className="surface overflow-hidden">
      {list.map((a) => (
        <button key={a.id} onClick={() => onOpen(a)}
          className={cn('grid w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-4 border-b px-4 py-2.5 text-left last:border-b-0 hover:bg-accent/50 md:grid-cols-[32px_minmax(0,1fr)_170px_96px_140px_16px]', a.hidden && 'opacity-55')}>
          <InstitutionMark name={a.institution || a.name} size={32} />
          <span className="min-w-0">
            <span className="block truncate text-[13.5px] font-medium">{a.name}{a.mask && <span className="font-normal text-muted-foreground"> ••{a.mask}</span>}</span>
            <span className="block truncate text-[11.5px] text-muted-foreground">{a.institution || KIND_LABEL[a.kind]}{a.hidden ? ' · hidden' : ''} · {ago(a.updatedAt)}</span>
            {a.kind === 'credit' && a.limit ? <Meter className="mt-1 h-1 max-w-[220px]" value={Math.abs(bal(a))} of={a.limit} tone={Math.abs(bal(a)) / a.limit > 0.3 ? 'warn' : 'primary'} /> : null}
          </span>
          <span className="hidden flex-wrap gap-1 md:flex">
            {(a.sources ?? []).map((s) => <span key={s} className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">{sourceLabel(s)}</span>)}
          </span>
          <Spark className="hidden md:block" values={(a.trend ?? []).map((p) => p.balance)} />
          <span className="amount text-right text-[14px] font-semibold tabular-nums"><Balance a={a} /></span>
          <ChevronRight className="hidden size-4 text-muted-foreground md:block" />
        </button>
      ))}
    </div>
  );
}

export function Accounts({ money, refresh }: { money: Money; refresh: () => void }) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [showHidden, setShowHidden] = React.useState(false);
  const all = money.accounts ?? [];
  if (!all.length) return <Empty title="No accounts yet" icon={<Landmark />}>Accounts appear after the first sync. Turn a source on in the Sources tab.</Empty>;
  const shown = all.filter((a) => showHidden || !a.hidden);
  const visible = all.filter((a) => !a.hidden);
  const assets = visible.filter((a) => bal(a) > 0).reduce((s, a) => s + bal(a), 0);
  const debts = visible.filter((a) => bal(a) < 0).reduce((s, a) => s - bal(a), 0);
  const trend = money.overview?.netWorthTrend ?? sumTrends(visible);
  const first = trend.length > 30 ? trend[trend.length - 31] : trend[0];
  const net = assets - debts;
  const change = first ? net - first.value : null;
  const invest = visible.filter((a) => a.kind === 'investment');
  const hidden = all.length - visible.length;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="grid gap-4">
          <StatCard label="Net worth" value={usd(net)} note={change != null ? (
            <span className="inline-flex items-center gap-1">{change >= 0 ? <ArrowUpRight className="size-3.5 text-ok" /> : <ArrowDownRight className="size-3.5" />}<span className="amount">{usd(Math.abs(change))}</span> in 30 days</span>
          ) : undefined} />
          <div className="grid grid-cols-2 gap-4">
            <StatCard label="Assets" value={usd(assets)} />
            <StatCard label="Debts" value={usd(debts)} />
          </div>
        </div>
        <section className="surface px-5 pt-4 pb-3">
          <div className="text-[12px] font-medium text-muted-foreground">Net worth, last 6 months</div>
          <div className="mt-2"><AreaTrend points={trend.slice(-180)} height={190} id="acct-worth" /></div>
        </section>
      </div>

      {KIND_ORDER.filter((k) => k !== 'investment').map((k) => {
        const list = shown.filter((a) => a.kind === k);
        if (!list.length) return null;
        const total = list.filter((a) => !a.hidden).reduce((s, a) => s + bal(a), 0);
        return (
          <Section key={k} title={KIND_LABEL[k]} count={list.length} action={<span className="amount text-[13px] font-semibold tabular-nums">{usd(total)}</span>}>
            <AccountRows list={list} onOpen={(a) => setOpenId(a.id)} />
          </Section>
        );
      })}

      {invest.length > 0 && (
        <button onClick={() => navigate('/money/investments')} className="surface flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-accent/40">
          <span className="pmark grid size-8 place-items-center rounded-[8px]" style={{ ['--h' as string]: 150 }}><LineChart className="size-4" /></span>
          <span className="flex-1"><span className="block text-[13.5px] font-medium">Investments</span><span className="block text-[11.5px] text-muted-foreground">{invest.length} account{invest.length === 1 ? '' : 's'} · holdings and trend</span></span>
          <span className="amount text-[14px] font-semibold tabular-nums">{usd(invest.reduce((s, a) => s + bal(a), 0))}</span>
          <ChevronRight className="size-4 text-muted-foreground" />
        </button>
      )}

      {hidden > 0 && <Button size="xs" variant="ghost" onClick={() => setShowHidden(!showHidden)}>{showHidden ? 'Hide' : 'Show'} {hidden} hidden account{hidden === 1 ? '' : 's'}</Button>}
      <AccountSheet a={all.find((x) => x.id === openId) ?? null} money={money} onClose={() => setOpenId(null)} refresh={refresh} />
    </div>
  );
}

export function Investments({ money, refresh }: { money: Money; refresh: () => void }) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const list = (money.accounts ?? []).filter((a) => a.kind === 'investment' && !a.hidden);
  const holdings = [...(money.holdings ?? [])].sort((a, b) => b.value - a.value);
  if (!list.length && !holdings.length) return <Empty title="No investment accounts yet" icon={<LineChart />}>Brokerage and retirement accounts show here after a sync, with holdings when your source sends them.</Empty>;
  const total = list.reduce((s, a) => s + bal(a), 0);
  const trend = sumTrends(list);
  const first = trend.length > 30 ? trend[trend.length - 31] : trend[0];
  const change = first ? total - first.value : null;
  const cost = holdings.filter((h) => h.costBasis != null);
  const gain = cost.reduce((s, h) => s + h.value - (h.costBasis as number), 0);
  const names = new Map((money.accounts ?? []).map((a) => [a.id, a.name]));
  const palette = [212, 150, 262, 28, 340, 190, 45, 300];
  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="grid gap-4">
          <StatCard label="Invested" value={usd(total)} note={change != null ? <span className="inline-flex items-center gap-1">{change >= 0 ? <ArrowUpRight className="size-3.5 text-ok" /> : <ArrowDownRight className="size-3.5" />}<span className="amount">{usd(Math.abs(change))}</span> in 30 days</span> : undefined} />
          {cost.length > 0 && <StatCard label="Gain on what you paid" value={<span className={gain >= 0 ? 'text-ok' : 'text-destructive'}>{gain >= 0 ? '+' : '−'}{usd(Math.abs(gain))}</span>} note={`across ${cost.length} holding${cost.length === 1 ? '' : 's'} with a cost on file`} />}
        </div>
        <section className="surface px-5 pt-4 pb-3">
          <div className="text-[12px] font-medium text-muted-foreground">Investments, last 6 months</div>
          <div className="mt-2"><AreaTrend points={trend.slice(-180)} height={190} id="invest" color="var(--ok)" /></div>
        </section>
      </div>

      {list.length > 1 && total > 0 && (
        <section className="surface px-5 py-4">
          <div className="mb-2 text-[12px] font-medium text-muted-foreground">Where it sits</div>
          <div className="flex h-3 overflow-hidden rounded-full">
            {list.map((a, i) => <span key={a.id} title={a.name} className="pmark h-full" style={{ ['--h' as string]: palette[i % palette.length], width: `${(bal(a) / total) * 100}%`, background: `hsl(${palette[i % palette.length]} 60% 55%)` }} />)}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
            {list.map((a, i) => <span key={a.id} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: `hsl(${palette[i % palette.length]} 60% 55%)` }} />{a.name} <span className="amount text-muted-foreground">{Math.round((bal(a) / total) * 100)}%</span></span>)}
          </div>
        </section>
      )}

      <Section title="Accounts" count={list.length}><AccountRows list={list} onOpen={(a) => setOpenId(a.id)} /></Section>

      {holdings.length > 0 && (
        <Section title="Holdings" count={holdings.length}>
          <div className="surface overflow-hidden">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_90px_120px_120px_100px] gap-x-4 border-b bg-muted/40 px-4 py-2 text-[11.5px] font-medium text-muted-foreground md:grid">
              <span>Holding</span><span>Account</span><span className="text-right">Shares</span><span className="text-right">Value</span><span className="text-right">Cost</span><span className="text-right">Gain</span>
            </div>
            {holdings.map((h, i) => {
              const g = h.costBasis != null ? h.value - h.costBasis : null;
              const pct = g != null && h.costBasis ? (g / h.costBasis) * 100 : null;
              return (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b px-4 py-2.5 last:border-b-0 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_90px_120px_120px_100px]">
                  <span className="min-w-0"><span className="block truncate text-[13.5px] font-medium">{h.symbol || h.name}</span>{h.symbol && <span className="block truncate text-[11.5px] text-muted-foreground">{h.name}</span>}</span>
                  <span className="hidden truncate text-[12.5px] text-muted-foreground md:block">{names.get(h.account) ?? h.account}</span>
                  <span className="amount hidden text-right text-[12.5px] tabular-nums md:block">{h.quantity != null ? h.quantity.toLocaleString('en-US', { maximumFractionDigits: 4 }) : ''}</span>
                  <span className="amount text-right text-[13.5px] font-medium tabular-nums">{usd(h.value, true)}</span>
                  <span className="amount hidden text-right text-[12.5px] text-muted-foreground tabular-nums md:block">{h.costBasis != null ? usd(h.costBasis, true) : ''}</span>
                  <span className={cn('amount hidden text-right text-[12.5px] tabular-nums md:block', g != null && (g >= 0 ? 'text-ok' : 'text-destructive'))}>{pct != null ? `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%` : ''}</span>
                </div>
              );
            })}
          </div>
        </Section>
      )}
      <p className="text-[11.5px] text-muted-foreground">Facts from your accounts only. Marshal never trades and never says what to buy or sell.</p>
      <AccountSheet a={(money.accounts ?? []).find((x) => x.id === openId) ?? null} money={money} onClose={() => setOpenId(null)} refresh={refresh} />
    </div>
  );
}
