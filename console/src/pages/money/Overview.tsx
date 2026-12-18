import * as React from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarClock, CheckCheck, Inbox, TriangleAlert } from 'lucide-react';
import { api, usePoll, type LedgerAccount, type Money, type MoneyTxns } from '@/lib/api';
import { navigate } from '@/lib/router';
import { Button } from '@/components/ui/button';
import { act, Empty, Markdown } from '@/components/common';
import { cn } from '@/lib/utils';
import { AreaTrend, PaceChart } from './charts';
import { ago, CategoryIcon, dayLabel, KIND_LABEL, KIND_ORDER, labelOf, Meter, TxnAmount, usd } from './shared';

function Card({ title, action, className, children }: { title: string; action?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn('surface flex flex-col', className)}>
      <header className="flex min-h-12 items-center justify-between gap-3 px-5 pt-3.5 pb-2">
        <h3 className="text-[13.5px] font-semibold">{title}</h3>
        {action}
      </header>
      <div className="flex-1 px-5 pb-4">{children}</div>
    </section>
  );
}

const Go = ({ to, children }: { to: string; children: React.ReactNode }) => (
  <button onClick={() => navigate(to)} className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground">
    {children}<ArrowRight className="size-3" />
  </button>
);

// This month against the same days of last month, in words and an arrow, never color alone.
function VsLast({ spent, last }: { spent: number | null; last: number | null }) {
  if (spent == null || !last) return <span>Nothing to compare with yet</span>;
  const pct = Math.round(((spent - last) / last) * 100);
  if (pct === 0) return <span>The same as this point last month</span>;
  const Icon = pct > 0 ? ArrowUpRight : ArrowDownRight;
  return <span className="inline-flex items-center gap-1"><Icon className="size-3.5" /><span className="amount">{Math.abs(pct)}%</span> {pct > 0 ? 'more' : 'less'} than this point last month</span>;
}

function Worth({ money }: { money: Money }) {
  const o = money.overview;
  const trend = o?.netWorthTrend ?? [];
  const month = trend.length > 30 ? trend[trend.length - 31] : trend[0];
  const change = o?.netWorth != null && month ? o.netWorth - month.value : null;
  const groups = KIND_ORDER.map((k) => ({ k, list: (money.accounts ?? []).filter((a: LedgerAccount) => a.kind === k && !a.hidden) }))
    .filter((g) => g.list.length);
  return (
    <section className="surface flex flex-col px-5 pt-4 pb-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[12px] font-medium text-muted-foreground">Net worth</div>
          <div className="amount mt-1 text-[30px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">{usd(o?.netWorth)}</div>
          {change != null && (
            <div className="mt-0.5 inline-flex items-center gap-1 text-[12px] text-muted-foreground">
              {change >= 0 ? <ArrowUpRight className="size-3.5 text-ok" /> : <ArrowDownRight className="size-3.5" />}
              <span className="amount">{usd(Math.abs(change))}</span> {change >= 0 ? 'up' : 'down'} in 30 days
            </div>
          )}
        </div>
        <Go to="/money/accounts">Accounts</Go>
      </div>
      <div className="mt-2"><AreaTrend points={trend.slice(-180)} height={150} id="worth" /></div>
      {groups.length > 0 && (
        <div className="mt-2 divide-y border-t">
          {groups.map(({ k, list }) => (
            <button key={k} onClick={() => navigate(k === 'investment' ? '/money/investments' : '/money/accounts')}
              className="flex w-full items-center justify-between gap-3 py-2 text-left text-[13px] hover:text-foreground">
              <span className="text-muted-foreground">{KIND_LABEL[k]} <span className="text-[11.5px]">· {list.length}</span></span>
              <span className="amount font-medium tabular-nums">{usd(list.reduce((s, a) => s + (a.balance ?? 0), 0))}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function Overview({ money, refresh }: { money: Money; refresh: () => void }) {
  const o = money.overview;
  const month = o?.month ?? new Date().toISOString().slice(0, 7);
  const recent = usePoll<MoneyTxns>(money.empty ? null : `/api/money/transactions?month=${month}`, 60000);
  const review = usePoll<MoneyTxns>(o?.toReview ? '/api/money/transactions?review=1' : null, 60000);
  const cats = money.categories;
  if (!o) return <Empty title="No numbers yet" icon={<Inbox />}>Turn on a source in the Sources tab and the overview fills in.</Empty>;
  // Budgets cover only some categories: what's left is counted over those, and the chart draws the budget line only
  // when they hold most of the month's spending, so rent without a budget never reads as being over.
  const set = (money.budgets ?? []).filter((b) => b.budget != null);
  const budget = set.length ? set.reduce((s, b) => s + (b.budget as number), 0) : null;
  const inBudget = set.reduce((s, b) => s + b.spent, 0);
  const left = budget != null ? budget - inBudget : null;
  const line = budget != null && o.spent ? (inBudget / o.spent >= 0.8 ? budget : null) : budget;
  const top = o.topCategories;
  const maxCat = Math.max(1, ...top.map((c) => Math.max(c.spent, c.budget ?? 0)));
  const credits = money.snapshot?.credits ?? [];
  return (
    <div className="space-y-4">
      {money.stale && (
        <div className="flex items-start gap-3 rounded-xl border border-signal/40 bg-signal/10 px-4 py-3 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
          <div className="flex-1">Your accounts last synced {ago(money.syncedAt)}. In the Claude app, say "Sync my money to Marshal", or copy the prompt from Sources.</div>
          <Button size="xs" variant="secondary" onClick={() => navigate('/money/sources')}>Sources</Button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section className="surface px-5 pt-4 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
            <div>
              <div className="text-[12px] font-medium text-muted-foreground">Spent in {o.label}</div>
              <div className="amount mt-1 text-[30px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">{usd(o.spent)}</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground"><VsLast spent={o.spent} last={o.lastMonthSameDay} /></div>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px]">
              {o.income != null && <div><div className="text-muted-foreground">Money in</div><div className="amount text-[15px] font-semibold text-ok tabular-nums">{usd(o.income)}</div></div>}
              {budget != null && <div title={`Across the ${set.length} categor${set.length === 1 ? 'y' : 'ies'} with a budget`}><div className="text-muted-foreground">{left != null && left < 0 ? 'Over budget' : 'Left in budgets'}</div>
                <div className={cn('amount text-[15px] font-semibold tabular-nums', left != null && left < 0 && 'text-destructive')}>{usd(left == null ? null : Math.abs(left))}</div>
                <div className="text-[11px] text-muted-foreground">{set.length} categor{set.length === 1 ? 'y' : 'ies'}</div></div>}
            </div>
          </div>
          <div className="mt-3 flex items-center gap-4 text-[11.5px] text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full bg-primary" />This month</span>
            <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-muted-foreground/60" />Last month</span>
            {line != null && <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dotted border-muted-foreground/60" />Budget</span>}
          </div>
          <div className="mt-1"><PaceChart pace={o.pace} budget={line} month={o.month} /></div>
        </section>
        <Worth money={money} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Spending by category" action={<Go to="/money/budgets">Budgets</Go>}>
          {top.length === 0 ? <p className="py-6 text-center text-[12.5px] text-muted-foreground">No spending this month yet.</p> : (
            <ul className="space-y-3">
              {top.map((c) => {
                const over = c.budget != null && c.spent > c.budget;
                return (
                  <li key={c.id} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
                    <CategoryIcon id={c.id} size={28} className="row-span-2" />
                    <span className="truncate text-[13px] font-medium">{c.label}</span>
                    <span className="amount text-right text-[13px] tabular-nums">{usd(c.spent)}{c.budget != null && <span className="text-muted-foreground"> / {usd(c.budget)}</span>}</span>
                    <Meter className="col-span-2" value={c.spent} of={c.budget ?? maxCat} tone={over ? 'bad' : 'primary'} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Coming up" action={<Go to="/money/recurring">Recurring</Go>}>
          {o.upcoming.length === 0 ? <p className="py-6 text-center text-[12.5px] text-muted-foreground">Nothing recurring in the next two weeks.</p> : (
            <ul className="divide-y">
              {o.upcoming.slice(0, 6).map((u) => (
                <li key={u.id} className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 py-2">
                  <span className="flex flex-col items-center rounded-lg bg-muted py-1 leading-none">
                    <span className="text-[9.5px] font-semibold text-muted-foreground uppercase">{dayLabel(u.due, { month: 'short' })}</span>
                    <span className="mt-0.5 text-[15px] font-semibold tabular-nums">{dayLabel(u.due, { day: 'numeric' })}</span>
                  </span>
                  <span className="min-w-0">
                    <span className="private block truncate text-[13px] font-medium">{u.name}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">{u.category ? labelOf(cats, u.category) : 'Bill'}</span>
                  </span>
                  <span className="amount text-[13px] font-medium tabular-nums">{usd(u.amount, true)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="To review" action={o.toReview > 0 && (
          <Button size="xs" variant="ghost" onClick={() => act(api.post('/api/money/review', { ids: 'all' }), 'Marked all as reviewed', () => { refresh(); review.refresh(); })}>
            <CheckCheck /> Mark all
          </Button>
        )}>
          {o.toReview === 0 ? (
            <div className="grid place-items-center gap-1 py-6 text-center text-[12.5px] text-muted-foreground"><CheckCheck className="size-5 text-ok" />All caught up.</div>
          ) : (
            <>
              <p className="mb-2 text-[12.5px] text-muted-foreground"><span className="font-semibold text-foreground">{o.toReview}</span> new since you last looked. Check the categories, then mark them reviewed.</p>
              <ul className="divide-y">
                {(review.data?.list ?? []).slice(0, 5).map((t) => (
                  <li key={t.id} className="grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-3 py-2">
                    <CategoryIcon id={t.category} size={26} />
                    <span className="min-w-0"><span className="private block truncate text-[13px]">{t.name}</span>
                      <span className="block truncate text-[11.5px] text-muted-foreground">{labelOf(cats, t.category)} · {dayLabel(t.date)}</span></span>
                    <TxnAmount amount={t.amount} className="text-[13px]" />
                  </li>
                ))}
              </ul>
              <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => navigate('/money/transactions?review=1')}>Review {o.toReview}</Button>
            </>
          )}
        </Card>
      </div>

      <Card title="Recent transactions" action={<Go to="/money/transactions">All transactions</Go>}>
        {(recent.data?.list ?? []).length === 0 ? <p className="py-6 text-center text-[12.5px] text-muted-foreground">No transactions this month yet.</p> : (
          <ul className="divide-y">
            {(recent.data?.list ?? []).slice(0, 8).map((t) => (
              <li key={t.id} className="grid grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-3 py-2 md:grid-cols-[30px_minmax(0,1fr)_180px_160px_110px]">
                <CategoryIcon id={t.category} />
                <span className="min-w-0"><span className="private block truncate text-[13.5px] font-medium">{t.name}{t.pending && <span className="ml-2 text-[11px] font-normal text-muted-foreground">Pending</span>}</span>
                  <span className="block truncate text-[11.5px] text-muted-foreground md:hidden">{labelOf(cats, t.category)} · {dayLabel(t.date)}</span></span>
                <span className="hidden truncate text-[12.5px] text-muted-foreground md:block">{labelOf(cats, t.category)}</span>
                <span className="hidden truncate text-[12.5px] text-muted-foreground md:block">{t.accountName} · {dayLabel(t.date)}</span>
                <TxnAmount amount={t.amount} className="text-right text-[13.5px] font-medium" />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {(money.report?.headline || credits.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {money.report?.headline && (
            <Card title="This week's money check" action={<span className="text-[11.5px] text-muted-foreground">{money.report.at ? ago(money.report.at) : ''}</span>}>
              <div className="private text-[13px] leading-relaxed">
                <p className="font-medium">{money.report.headline}</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">{money.report.lines.map((l, i) => <li key={i}><Markdown text={l} /></li>)}</ul>
              </div>
            </Card>
          )}
          {credits.length > 0 && (
            <Card title="Card credits to use">
              <ul className="divide-y">
                {credits.map((c, i) => (
                  <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2 text-[13px]">
                    <span className="min-w-0"><span className="block truncate font-medium">{c.name}</span><span className="block truncate text-[11.5px] text-muted-foreground">{c.card}{c.expires ? ` · ends ${dayLabel(c.expires)}` : ''}</span></span>
                    <span className="amount tabular-nums">{usd(c.amount)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
      <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground"><CalendarClock className="size-3.5" />Numbers only, read-only. Marshal never moves money and never says what to buy or sell.</p>
    </div>
  );
}
