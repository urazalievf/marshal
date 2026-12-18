import { Sparkles, Target } from 'lucide-react';
import { api, type Money, type MoneyBudget } from '@/lib/api';
import { canAct, useMe } from '@/lib/me';
import { Button } from '@/components/ui/button';
import { CommitInput } from '@/components/ui/field';
import { act, Empty } from '@/components/common';
import { cn } from '@/lib/utils';
import { CategoryIcon, Meter, usd } from './shared';

const PACE: Record<NonNullable<MoneyBudget['pace']>, { text: string; cls: string }> = {
  under: { text: 'Under pace', cls: 'text-ok' }, on: { text: 'On pace', cls: 'text-muted-foreground' }, over: { text: 'Over pace', cls: 'text-destructive' },
};

// How far into the month today is, from the pace curve the server sends (days so far over days in the month).
const elapsed = (money: Money) => {
  const p = money.overview?.pace ?? [];
  return p.length ? p.filter((d) => d.thisMonth != null).length / p.length : 0;
};

export function Budgets({ money, refresh }: { money: Money; refresh: () => void }) {
  const me = useMe();
  const can = canAct(me, 'money');
  const rows = money.budgets ?? [];
  const f = elapsed(money);
  const set = (id: string, v: number | null, label: string) =>
    act(api.post('/api/money/budget', { category: id, amount: v }), v == null ? `${label}: no budget` : `${label}: ${usd(v)} a month`, refresh);
  const withBudget = rows.filter((r) => r.budget != null);
  const total = withBudget.reduce((s, r) => s + (r.budget as number), 0);
  const spentIn = withBudget.reduce((s, r) => s + r.spent, 0);
  const spentAll = rows.reduce((s, r) => s + r.spent, 0);
  const expected = total * f;
  const diff = spentIn - expected;
  const suggest = rows.filter((r) => r.budget == null && (r.avg3 ?? 0) > 0);
  // A category without a budget is drawn in grey against the biggest spend, so its bar shows size, not a verdict.
  const most = Math.max(1, ...rows.map((r) => r.spent));
  if (!rows.length) return <Empty title="No spending to budget yet" icon={<Target />}>Budgets fill in from your categories once a few weeks of transactions are in.</Empty>;

  return (
    <div className="space-y-4">
      <section className="surface px-5 py-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[12px] font-medium text-muted-foreground">{money.overview?.label ?? 'This month'}'s budget</div>
            <div className="mt-1 text-[28px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">
              <span className="amount">{usd(spentIn)}</span>
              <span className="text-[17px] font-medium text-muted-foreground"> of <span className="amount">{total ? usd(total) : 'no budget yet'}</span></span>
            </div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              {total ? (Math.abs(diff) < total * 0.03 ? 'Right on pace for this point in the month'
                : <><span className="amount font-medium text-foreground">{usd(Math.abs(diff))}</span> {diff > 0 ? 'ahead of' : 'behind'} the pace for this point in the month</>)
                : 'Set a monthly amount per category to see your pace.'}
              {spentAll > spentIn && <> · <span className="amount">{usd(spentAll - spentIn)}</span> in categories without a budget</>}
            </div>
          </div>
          {can && suggest.length > 0 && (
            <Button size="sm" variant="secondary" onClick={async () => { for (const r of suggest) await api.post('/api/money/budget', { category: r.id, amount: Math.ceil((r.avg3 ?? 0) / 10) * 10 }); act(Promise.resolve({}), `Set ${suggest.length} budgets from your 3-month averages`, refresh); }}>
              <Sparkles /> Fill in from 3-month averages
            </Button>
          )}
        </div>
        {total > 0 && <Meter className="mt-3 h-2.5" value={spentIn} of={total} marker={expected} tone={spentIn > total ? 'bad' : diff > total * 0.05 ? 'warn' : 'primary'} />}
        {total > 0 && <div className="mt-1.5 text-[11px] text-muted-foreground">The mark shows where spending would be today if it ran evenly through the month.</div>}
      </section>

      <div className="surface overflow-hidden">
        <div className="hidden grid-cols-[30px_minmax(0,1.3fr)_minmax(0,2fr)_100px_120px_100px_100px] items-center gap-x-4 border-b bg-muted/40 px-4 py-2 text-[11.5px] font-medium text-muted-foreground md:grid">
          <span /><span>Category</span><span>This month</span><span className="text-right">Spent</span><span className="text-right">Budget</span><span className="text-right">Last month</span><span className="text-right">3-month avg</span>
        </div>
        {rows.map((r) => {
          const over = r.budget != null && r.spent > r.budget;
          return (
            <div key={r.id} className="grid grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b px-4 py-2.5 last:border-b-0 md:grid-cols-[30px_minmax(0,1.3fr)_minmax(0,2fr)_100px_120px_100px_100px]">
              <CategoryIcon id={r.id} />
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-medium">{r.label}</span>
                <span className={cn('block text-[11.5px]', r.pace ? PACE[r.pace].cls : 'text-muted-foreground')}>
                  {r.budget == null ? 'No budget' : over ? <><span className="amount">{usd(r.spent - r.budget)}</span> over</> : r.pace ? PACE[r.pace].text : <><span className="amount">{usd(r.budget - r.spent)}</span> left</>}
                </span>
              </span>
              <span className="amount text-right text-[13.5px] font-medium tabular-nums md:hidden">{usd(r.spent)}</span>
              <Meter className="col-span-3 md:col-span-1" value={r.spent} of={r.budget ?? most} marker={r.budget != null ? r.budget * f : null} tone={over ? 'bad' : r.budget == null ? 'muted' : 'primary'} />
              <span className="amount hidden text-right text-[13.5px] font-medium tabular-nums md:block">{usd(r.spent)}</span>
              <span className="hidden md:block">
                <CommitInput aria-label={`Monthly budget for ${r.label}`} inputMode="decimal" placeholder="Set"
                  value={r.budget == null ? '' : String(r.budget)} disabled={!can}
                  onCommit={(v) => { const n = v.trim() === '' ? null : Number(v.replace(/[$,\s]/g, '')); if (n === null || (Number.isFinite(n) && n >= 0)) set(r.id, n, r.label); }}
                  className="amount h-7 text-right tabular-nums" />
              </span>
              <span className="amount hidden text-right text-[12.5px] text-muted-foreground tabular-nums md:block">{usd(r.lastMonth)}</span>
              <span className="amount hidden text-right text-[12.5px] text-muted-foreground tabular-nums md:block">{r.avg3 == null ? '' : usd(r.avg3)}</span>
            </div>
          );
        })}
      </div>
      <p className="text-[11.5px] text-muted-foreground">Leave a budget empty to just watch a category. Transfers and card payments never count.</p>
    </div>
  );
}
