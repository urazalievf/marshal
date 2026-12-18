import { EyeOff, Repeat } from 'lucide-react';
import { api, type Money, type MoneyRecurring } from '@/lib/api';
import { canAct, useMe } from '@/lib/me';
import { Button } from '@/components/ui/button';
import { act, Empty, Section } from '@/components/common';
import { CategoryIcon, dayLabel, labelOf, StatCard, usd } from './shared';

// What a charge costs in a month, whatever its rhythm.
const PER_MONTH: Record<MoneyRecurring['every'], number> = { week: 52 / 12, '2 weeks': 26 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 };
const EVERY: Record<MoneyRecurring['every'], string> = { week: 'Every week', '2 weeks': 'Every 2 weeks', month: 'Monthly', quarter: 'Every 3 months', year: 'Yearly' };

function Rows({ list, money, refresh }: { list: MoneyRecurring[]; money: Money; refresh: () => void }) {
  const me = useMe();
  const accounts = new Map((money.accounts ?? []).map((a) => [a.id, a.name]));
  return (
    <div className="surface overflow-hidden">
      {list.map((r) => (
        <div key={r.id} className="grid grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-x-4 border-b px-4 py-2.5 last:border-b-0 md:grid-cols-[30px_minmax(0,1fr)_150px_110px_120px_32px]">
          <CategoryIcon id={r.category} />
          <span className="min-w-0">
            <span className="private block truncate text-[13.5px] font-medium">{r.name}</span>
            <span className="block truncate text-[11.5px] text-muted-foreground">{EVERY[r.every]} · {labelOf(money.categories, r.category)}{r.account && accounts.get(r.account) ? ` · ${accounts.get(r.account)}` : ''}</span>
          </span>
          <span className="hidden text-[12.5px] text-muted-foreground md:block">{r.active ? `Next ${dayLabel(r.next, { weekday: 'short', month: 'short', day: 'numeric' })}` : `Last ${dayLabel(r.last)}`}</span>
          <span className="hidden text-right text-[12px] text-muted-foreground md:block"><span className="amount">{usd(r.amount * PER_MONTH[r.every])}</span>/mo</span>
          <span className={`amount text-right text-[13.5px] font-medium tabular-nums ${r.flow === 'in' ? 'text-ok' : ''}`}>{r.flow === 'in' ? '+' : ''}{usd(r.amount, true)}</span>
          {canAct(me, 'money') ? (
            <Button size="icon-sm" variant="ghost" className="hidden md:inline-flex" aria-label={`${r.name} is not recurring`} title="Not recurring: hide it"
              onClick={() => act(api.post('/api/money/recurring', { id: r.id, hidden: true }), `${r.name} hidden`, refresh)}><EyeOff /></Button>
          ) : <span className="hidden md:block" />}
        </div>
      ))}
    </div>
  );
}

export function Recurring({ money, refresh }: { money: Money; refresh: () => void }) {
  const all = money.recurring ?? [];
  if (!all.length) return <Empty title="Nothing recurring found yet" icon={<Repeat />}>Marshal finds subscriptions, bills and paychecks once a charge has come back a few times at a steady rhythm.</Empty>;
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const out = all.filter((r) => r.flow === 'out' && r.active);
  const next = out.filter((r) => r.next <= soon);
  const later = out.filter((r) => r.next > soon);
  const income = all.filter((r) => r.flow === 'in' && r.active);
  const stopped = all.filter((r) => !r.active);
  const monthly = out.reduce((s, r) => s + r.amount * PER_MONTH[r.every], 0);
  const subs = out.filter((r) => r.category === 'subscriptions');
  const dueSoon = next.filter((r) => r.next >= today).reduce((s, r) => s + r.amount, 0);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Recurring costs" value={usd(monthly)} note={`a month, across ${out.length} bills and subscriptions`} />
        <StatCard label="Due in the next 2 weeks" value={usd(dueSoon)} note={`${next.length} charge${next.length === 1 ? '' : 's'}`} />
        <StatCard label="Subscriptions" value={usd(subs.reduce((s, r) => s + r.amount * PER_MONTH[r.every], 0))} note={`a month, ${subs.length} of them, ${usd(subs.reduce((s, r) => s + r.amount * PER_MONTH[r.every], 0) * 12)} a year`} />
      </div>
      {next.length > 0 && <Section title="In the next 2 weeks" count={next.length}><Rows list={next} money={money} refresh={refresh} /></Section>}
      {later.length > 0 && <Section title="Later" count={later.length}><Rows list={later} money={money} refresh={refresh} /></Section>}
      {income.length > 0 && <Section title="Money coming in" count={income.length}><Rows list={income} money={money} refresh={refresh} /></Section>}
      {stopped.length > 0 && <Section title="Stopped" count={stopped.length}><div className="opacity-70"><Rows list={stopped} money={money} refresh={refresh} /></div></Section>}
      <p className="text-[11.5px] text-muted-foreground">Found from your transactions: the same merchant at a steady rhythm and a steady amount. Hide one that is not really recurring.</p>
    </div>
  );
}
