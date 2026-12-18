import { ArrowRightLeft } from 'lucide-react';
import { type Money } from '@/lib/api';
import { Empty, Section } from '@/components/common';
import { cn } from '@/lib/utils';
import { CashflowBars } from './charts';
import { StatCard, usd } from './shared';

const rate = (income: number, net: number) => (income > 0 ? Math.round((net / income) * 100) : null);

export function Cashflow({ money }: { money: Money }) {
  // Months before the first transaction are empty, not months of zero: leave them out of the chart, table and averages.
  const all = money.cashflow ?? [];
  const first = all.findIndex((r) => r.income || r.spent);
  const rows = first < 0 ? [] : all.slice(first);
  if (!rows.length) return <Empty title="No cash flow yet" icon={<ArrowRightLeft />}>Money in and out by month shows here once there are transactions.</Empty>;
  const current = money.overview?.month;
  // Averages leave out the month still running, so a half month doesn't pull them down.
  const done = rows.filter((r) => r.month !== current);
  const base = done.length ? done : rows;
  const avg = (f: (r: (typeof rows)[number]) => number) => base.reduce((s, r) => s + f(r), 0) / base.length;
  const income = avg((r) => r.income);
  const spent = avg((r) => r.spent);
  const saved = rate(income, income - spent);
  const span = `${base.length} full month${base.length === 1 ? '' : 's'}`;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Money in, a month" value={usd(income)} note={`average of ${span}`} />
        <StatCard label="Spent, a month" value={usd(spent)} note={`average of ${span}`} />
        <StatCard label="Left over, a month" value={<span className={income - spent < 0 ? 'text-destructive' : undefined}>{usd(income - spent)}</span>} />
        <StatCard label="Savings rate" value={saved == null ? 'n/a' : `${saved}%`} note="of what came in" />
      </div>

      <section className="surface px-5 pt-4 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] font-medium text-muted-foreground">Money in and spent, by month</div>
          <div className="flex items-center gap-4 text-[11.5px] text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-ok" />Money in</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-primary" />Spent</span>
          </div>
        </div>
        <div className="mt-3"><CashflowBars rows={rows} /></div>
      </section>

      <Section title="By month" count={rows.length}>
        <div className="surface overflow-hidden">
          <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,1fr))] gap-x-4 border-b bg-muted/40 px-4 py-2 text-[11.5px] font-medium text-muted-foreground md:grid-cols-[minmax(0,1fr)_repeat(3,130px)_100px]">
            <span>Month</span><span className="text-right">Money in</span><span className="text-right">Spent</span><span className="text-right">Left over</span><span className="hidden text-right md:block">Saved</span>
          </div>
          {[...rows].reverse().map((r) => {
            const pct = rate(r.income, r.net);
            return (
              <div key={r.month} className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,1fr))] items-center gap-x-4 border-b px-4 py-2.5 text-[13px] last:border-b-0 md:grid-cols-[minmax(0,1fr)_repeat(3,130px)_100px]">
                <span className="truncate font-medium">{r.label}{r.month === current && <span className="font-normal text-muted-foreground"> so far</span>}</span>
                <span className="amount text-right tabular-nums">{usd(r.income)}</span>
                <span className="amount text-right tabular-nums">{usd(r.spent)}</span>
                <span className={cn('amount text-right font-medium tabular-nums', r.net >= 0 ? 'text-ok' : 'text-destructive')}>{r.net >= 0 ? '+' : '−'}{usd(Math.abs(r.net))}</span>
                <span className="amount hidden text-right text-muted-foreground tabular-nums md:block">{pct == null ? '' : `${pct}%`}</span>
              </div>
            );
          })}
        </div>
      </Section>
      <p className="text-[11.5px] text-muted-foreground">Transfers between your own accounts and card payments don't count as money in or spent.</p>
    </div>
  );
}
