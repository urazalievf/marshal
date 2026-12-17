import * as React from 'react';
import { ArrowDownRight, ArrowUpRight, Copy, FileUp, Landmark, RefreshCw } from 'lucide-react';
import { api, usePoll, type Money, type MoneyAccount, type MoneySnapshot } from '@/lib/api';
import { navigate } from '@/lib/router';
import { canAct, isOwner, useMe } from '@/lib/me';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { act, Empty, PageHeader, Section, Tag } from '@/components/common';
import { ChartCard, Lines, pointsAsRows, type Series } from '@/components/charts';
import { dayLabel, useInsights, type Point } from '@/lib/insights';

const WORTH: Series[] = [{ key: 'value', label: 'Net worth', color: 'var(--series-1)' }];
const SPENT: Series[] = [{ key: 'value', label: 'Spent this month', color: 'var(--series-1)' }];

// Net worth and this month's spending, one point a day from Marshal's own history; blurred with amounts hidden.
function Trend({ worth, spent }: { worth: Point[]; spent: Point[] }) {
  const has = (p: Point[]) => p.filter((x) => x.value != null);
  const empty = 'Fills in from today, one point a day.';
  const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
  const table = (p: Point[], label: string) => ({ columns: ['Day', label], rows: has(p).map((x) => [dayLabel(x.day), money(x.value as number)]) });
  return (
    <Section title="Trend, last 60 days">
      <div className="amount grid gap-4 lg:grid-cols-2">
        <ChartCard title="Net worth" table={table(worth, 'Net worth')} empty={has(worth).length ? null : empty}>
          <Lines rows={pointsAsRows(worth)} series={WORTH} fit prefix="$" fmt={money} />
        </ChartCard>
        <ChartCard title="Spent this month" sub="Resets each month" table={table(spent, 'Spent')} empty={has(spent).length ? null : empty}>
          <Lines rows={pointsAsRows(spent)} series={SPENT} prefix="$" fmt={money} />
        </ChartCard>
      </div>
    </Section>
  );
}

const usd = (n: number | null | undefined, cents = false) => (n === null || n === undefined ? 'n/a'
  : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 }));
const shortDay = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : '');
const KIND: Record<MoneyAccount['kind'], string> = { cash: 'Cash', credit: 'Credit cards', investment: 'Investments', loan: 'Loans', other: 'Other' };
const SOURCE = { claude: 'Claude Personal Finance', copilot: 'Copilot Money', csv: 'a CSV import' };

function Stat({ label, value, note }: { label: string; value: string; note?: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card px-4 py-3">
      <div className="text-[11.5px] text-muted-foreground">{label}</div>
      <div className="amount mt-0.5 text-[22px] font-semibold tracking-tight tabular-nums">{value}</div>
      {note && <div className="mt-0.5 text-[11.5px] text-muted-foreground">{note}</div>}
    </div>
  );
}

// This month against the same days of last month, in words and an arrow, never color alone.
function Pace({ spent, last }: { spent: number | null; last: number | null }) {
  if (spent === null || !last) return null;
  const pct = Math.round(((spent - last) / last) * 100);
  const up = pct > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return <span className="inline-flex items-center gap-0.5"><Icon className="size-3" />{Math.abs(pct)}% {up ? 'more' : 'less'} than the same days last month</span>;
}

// Top categories: one hue, each bar labeled with its name and amount, the longest bar the biggest spend.
function Categories({ list }: { list: MoneySnapshot['month']['categories'] }) {
  const max = Math.max(...list.map((c) => c.spent), 1);
  return (
    <div className="space-y-2.5 rounded-lg border bg-card px-4 py-3.5">
      {list.map((c) => (
        <div key={c.name} className="grid grid-cols-[140px_1fr_80px] items-center gap-3 text-[12.5px]" title={`${c.name}: ${usd(c.spent)}`}>
          <span className="truncate">{c.name}</span>
          <div className="h-2.5 rounded-sm bg-muted/50">
            <div className="h-full rounded-r-[4px] bg-primary/80" style={{ width: `${Math.max(2, (c.spent / max) * 100)}%` }} />
          </div>
          <span className="amount text-right tabular-nums">{usd(c.spent)}</span>
        </div>
      ))}
    </div>
  );
}

function Rows({ rows }: { rows: { key: string; left: React.ReactNode; right: React.ReactNode; sub?: React.ReactNode }[] }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      {rows.map((r) => (
        <div key={r.key} className="flex min-h-10 items-center gap-3 border-b px-4 py-2 text-[12.5px] last:border-b-0">
          <div className="min-w-0 flex-1"><div className="truncate">{r.left}</div>{r.sub && <div className="text-[11.5px] text-muted-foreground">{r.sub}</div>}</div>
          <div className="amount shrink-0 tabular-nums">{r.right}</div>
        </div>
      ))}
    </div>
  );
}

// The prompt for a Claude chat with Personal Finance on: Claude reads the banks there and sends the numbers here.
function CopyPrompt({ money, size = 'sm' }: { money: Money; size?: 'sm' | 'xs' }) {
  if (!money.prompt) return null;
  return (
    <Button size={size} variant="secondary" onClick={() => act(navigator.clipboard.writeText(money.prompt || '').then(() => ({ ok: true })), 'Copied. Paste it in a Claude chat with Personal Finance on')}>
      <Copy /> Copy prompt for Claude
    </Button>
  );
}

// A bank's CSV export: accounts with a Balance column, or transactions with Date and Amount.
function ImportCsv({ refresh, size = 'sm' }: { refresh: () => void; size?: 'sm' | 'xs' }) {
  const input = React.useRef<HTMLInputElement>(null);
  const read = async (f: File | undefined) => {
    if (!f) return;
    const csv = await f.text();
    await act(api.post<{ accounts: number; spent: number | null }>('/api/money/import', { csv }), (r) => `Imported: ${r.accounts} account${r.accounts === 1 ? '' : 's'}${r.spent !== null ? ', this month\'s spending' : ''}`, refresh);
    if (input.current) input.current.value = '';
  };
  return (
    <>
      <input ref={input} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => read(e.target.files?.[0])} />
      <Button size={size} variant="secondary" onClick={() => input.current?.click()}><FileUp /> Import CSV</Button>
    </>
  );
}

function Setup({ money, refresh }: { money: Money; refresh: () => void }) {
  const me = useMe();
  if (money.source === 'claude') {
    return (
      <Empty icon={<Landmark />} title="Waiting for Personal Finance">
        In the Claude app on this Mac, start a chat with Personal Finance on and paste the prompt below. Claude reads your banks there
        and sends the numbers here. Once per Mac, run marshal money connect in Terminal and reopen the Claude app.
        {canAct(me, 'money') && <div className="mt-3"><CopyPrompt money={money} /></div>}
      </Empty>
    );
  }
  if (money.source === 'csv') {
    return (
      <Empty icon={<Landmark />} title="No numbers yet">
        Import a CSV export from your bank: one with a Balance column for your accounts, or one with Date and Amount columns for spending.
        {canAct(me, 'money') ? <div className="mt-3"><ImportCsv refresh={refresh} /></div> : null}
      </Empty>
    );
  }
  return (
    <Empty icon={<Landmark />} title="No numbers yet">
      The Balances agent reads Copilot Money, and any read tools you add, on its schedule in Settings, under Agents.
      {canAct(me, 'money') && <div className="mt-3"><Button size="sm" onClick={() => act(api.post('/api/money/refresh'), 'Reading your accounts', refresh)}><RefreshCw /> Read them now</Button></div>}
    </Empty>
  );
}

export function MoneyPage() {
  const me = useMe();
  const { data, error, refresh } = usePoll<Money>('/api/money', 30000);
  const trend = useInsights().data?.money;
  const s = data?.snapshot;
  const kinds = s ? (Object.keys(KIND) as MoneyAccount['kind'][]).map((k) => ({ k, list: s.accounts.filter((a) => a.kind === k) })).filter((g) => g.list.length) : [];
  const sum = (k: MoneyAccount['kind']) => s?.accounts.filter((a) => a.kind === k).reduce((n, a) => n + a.balance, 0) ?? 0;
  return (
    <>
      <PageHeader title="Money" sub={s ? `From ${SOURCE[s.source]} · as of ${shortDay(s.asOf) || new Date(s.at).toLocaleDateString()}` : data ? `Source: ${SOURCE[data.source]}` : undefined}>
        <Tag area="money" />
        {data?.source === 'claude' && s && canAct(me, 'money') && <CopyPrompt money={data} />}
        {data?.source === 'csv' && s && canAct(me, 'money') && <ImportCsv refresh={refresh} />}
        {data?.source === 'copilot' && s && canAct(me, 'money') && (
          <Button size="sm" variant="ghost" disabled={data.running} onClick={() => act(api.post('/api/money/refresh'), 'Reading your accounts', refresh)}>
            <RefreshCw className={data.running ? 'animate-spin' : ''} /> {data.running ? 'Reading…' : 'Refresh'}
          </Button>
        )}
      </PageHeader>
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[880px] px-4 pt-5 pb-10 md:px-8 md:pt-7">
          {!data ? <div className="py-20 text-center text-muted-foreground">{error ? `Cannot load: ${error}` : 'Loading…'}</div>
            : !data.on ? (
              <Empty icon={<Landmark />} title="Money is off">
                {isOwner(me) ? <>Turn it on in <button className="underline" onClick={() => navigate('/settings/privacy')}>Settings &gt; Privacy</button>.</> : 'Ask the owner to turn it on.'}
              </Empty>
            ) : !s ? <Setup money={data} refresh={refresh} /> : (
              <>
                <div className="mb-8 grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Stat label="Net worth" value={usd(s.netWorth)} />
                  <Stat label="Cash" value={usd(sum('cash'))} note={((n) => `${n} account${n === 1 ? '' : 's'}`)(s.accounts.filter((a) => a.kind === 'cash').length)} />
                  {/* || 0: with no card owed, -0 would show as "-$0". */}
                  <Stat label="Owed on cards" value={usd(-sum('credit') || 0)} />
                  <Stat label={`Spent in ${s.month.label || 'this month'}`} value={usd(s.month.spent)} note={<Pace spent={s.month.spent} last={s.month.lastMonth} />} />
                </div>

                {s.month.categories.length > 0 && <Section title="Where it went this month"><Categories list={s.month.categories} /></Section>}
                {trend && <Trend worth={trend.netWorth} spent={trend.spent} />}

                <div className="grid gap-x-6 md:grid-cols-2">
                  <Section title="Due in the next two weeks" count={s.upcoming.length}>
                    {s.upcoming.length ? <Rows rows={s.upcoming.map((u, i) => ({ key: `${u.name}${i}`, left: u.name, sub: u.due ? `Due ${shortDay(u.due)}` : undefined, right: usd(u.amount, true) }))} />
                      : <div className="text-[12.5px] text-muted-foreground">Nothing due.</div>}
                  </Section>
                  <Section title="Card credits to use" count={s.credits.length}>
                    {s.credits.length ? <Rows rows={s.credits.map((c, i) => ({ key: `${c.name}${i}`, left: c.name, sub: [c.card, c.expires && `ends ${shortDay(c.expires)}`].filter(Boolean).join(' · '), right: usd(c.amount) }))} />
                      : <div className="text-[12.5px] text-muted-foreground">None ending soon.</div>}
                  </Section>
                </div>

                {kinds.map(({ k, list }) => (
                  <Section key={k} title={KIND[k]} count={list.length}>
                    <Rows rows={list.map((a, i) => ({ key: `${a.name}${i}`, left: a.name, sub: a.institution, right: usd(a.balance, true) }))} />
                  </Section>
                ))}

                {data.report && (
                  <Section title="This week's money check">
                    <div className="rounded-lg border bg-card px-4 py-3 text-[12.5px] leading-[1.6]">
                      <div className="font-medium">{data.report.headline}</div>
                      <ul className="mt-1 list-disc pl-4 text-muted-foreground">{data.report.lines.map((l) => <li key={l}>{l}</li>)}</ul>
                    </div>
                  </Section>
                )}
                <div className="text-[11.5px] text-muted-foreground">
                  <Badge>{SOURCE[s.source]}</Badge> Numbers only, read-only. Marshal never moves money and never says what to buy or sell.
                </div>
              </>
            )}
        </div>
      </div>
    </>
  );
}
