import * as React from 'react';
import { CheckCheck, ChevronLeft, ChevronRight, Repeat, Search, X } from 'lucide-react';
import { api, usePoll, type Money, type MoneyTxn, type MoneyTxns } from '@/lib/api';
import { canAct, useMe } from '@/lib/me';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/textarea';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { act, Empty } from '@/components/common';
import { cn } from '@/lib/utils';
import { CategoryIcon, dayLabel, labelOf, monthLabel, shiftMonth, sourceLabel, TxnAmount, usd } from './shared';

const qs = (o: Record<string, string>) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = React.useState(v);
  React.useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

function Detail({ t, money, onClose, after }: { t: MoneyTxn | null; money: Money; onClose: () => void; after: () => void }) {
  const me = useMe();
  const can = canAct(me, 'money');
  const [category, setCategory] = React.useState('');
  const [always, setAlways] = React.useState(false);
  const [note, setNote] = React.useState('');
  React.useEffect(() => { if (t) { setCategory(t.category); setAlways(false); setNote(t.note || ''); } }, [t]);
  if (!t) return <Sheet open={false} onOpenChange={onClose}><span /></Sheet>;
  const save = (change: Record<string, unknown>, ok: string) => act(api.post<{ changed: number }>('/api/money/transaction', { id: t.id, ...change }),
    (r) => (change.always && r.changed > 1 ? `${ok}, ${r.changed} transactions` : ok), after);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={<span className="private">{t.name}</span>} description={`${dayLabel(t.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} · ${t.accountName}`}>
        <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <div className="flex items-center gap-4">
            <CategoryIcon id={t.category} size={44} />
            <div>
              <TxnAmount amount={t.amount} className="text-[26px] font-semibold tracking-tight" />
              <div className="text-[12px] text-muted-foreground">{t.pending ? 'Pending · ' : ''}{t.amount > 0 ? 'Money in' : 'Money out'}{t.recurring ? ' · recurring' : ''}</div>
            </div>
          </div>
          {t.raw && t.raw !== t.name && <div className="rounded-lg bg-muted px-3 py-2 font-mono text-[11.5px] text-muted-foreground"><span className="private">{t.raw}</span></div>}

          <div className="space-y-2">
            <label className="text-[12px] font-medium" htmlFor="txn-cat">Category</label>
            <div className="flex gap-2">
              <Select id="txn-cat" value={category} disabled={!can} onChange={(e) => setCategory(e.target.value)} className="flex-1">
                {(money.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
              <Button size="sm" disabled={!can || (category === t.category && !always)} onClick={() => save({ category, always }, 'Category saved')}>Save</Button>
            </div>
            <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <input type="checkbox" checked={always} disabled={!can} onChange={(e) => setAlways(e.target.checked)} className="size-3.5 accent-[var(--primary)]" />
              <span>Always use this for <span className="private font-medium text-foreground">{t.name}</span>, past and future</span>
            </label>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5">
            <div>
              <div className="text-[13px] font-medium">Leave out of spending and income</div>
              <div className="text-[11.5px] text-muted-foreground">For a transfer between your accounts or a card payment.</div>
            </div>
            <Switch checked={t.excluded} disabled={!can} onCheckedChange={(v) => save({ excluded: v }, v ? 'Left out' : 'Counted again')} />
          </div>

          <div className="space-y-2">
            <label className="text-[12px] font-medium" htmlFor="txn-note">Note</label>
            <Textarea id="txn-note" value={note} disabled={!can} rows={2} onChange={(e) => setNote(e.target.value)} placeholder="Only on this Mac" className="private" />
            {note !== (t.note || '') && <Button size="xs" variant="secondary" onClick={() => save({ note }, 'Note saved')}>Save note</Button>}
          </div>

          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-y-1.5 text-[12.5px]">
            <dt className="text-muted-foreground">Account</dt><dd>{t.accountName}</dd>
            <dt className="text-muted-foreground">From</dt><dd>{t.sources.map(sourceLabel).join(', ') || 'n/a'}</dd>
            {t.sources.length > 1 && <><dt className="text-muted-foreground">Merged</dt><dd>Sent by {t.sources.length} sources, kept once</dd></>}
            {t.srcCategory && <><dt className="text-muted-foreground">Source's category</dt><dd>{t.srcCategory}</dd></>}
          </dl>
        </div>
        <div className="flex justify-end gap-2 border-t px-5 py-3">
          {!t.reviewed && can && <Button size="sm" variant="secondary" onClick={() => save({ reviewed: true }, 'Reviewed')}><CheckCheck /> Mark reviewed</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function Transactions({ money, refresh }: { money: Money; refresh: () => void }) {
  const me = useMe();
  const can = canAct(me, 'money');
  const now = money.overview?.month ?? new Date().toISOString().slice(0, 7);
  const [month, setMonth] = React.useState(now);
  const [q, setQ] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [account, setAccount] = React.useState('');
  const [review, setReview] = React.useState(() => new URLSearchParams(window.location.search).get('review') === '1');
  const [openId, setOpenId] = React.useState<string | null>(null);
  const query = useDebounced(q);
  const path = `/api/money/transactions?${qs({ month: review ? '' : month, q: query, category, account, review: review ? '1' : '' })}`;
  const { data, refresh: reload } = usePoll<MoneyTxns>(path, 60000);
  const list = data?.list ?? [];
  const after = () => { reload(); refresh(); };
  const months = data?.months ?? [];
  const oldest = months.at(-1);
  const byDay = React.useMemo(() => {
    const m = new Map<string, MoneyTxn[]>();
    for (const t of list) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return [...m];
  }, [list]);
  const out = list.filter((t) => t.amount < 0 && !t.excluded).reduce((s, t) => s - t.amount, 0);
  const inn = list.filter((t) => t.amount > 0 && !t.excluded).reduce((s, t) => s + t.amount, 0);
  const quick = (t: MoneyTxn, cat: string) => act(api.post('/api/money/transaction', { id: t.id, category: cat }), `${labelOf(money.categories, cat)}`, after);
  const toReview = money.overview?.toReview ?? 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className={cn('flex items-center rounded-lg border bg-card', review && 'opacity-50')}>
          <Button size="icon-sm" variant="ghost" aria-label="Previous month" disabled={review || (!!oldest && month <= oldest)} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft /></Button>
          <span className="w-[128px] text-center text-[13px] font-medium">{monthLabel(month)}</span>
          <Button size="icon-sm" variant="ghost" aria-label="Next month" disabled={review || month >= now} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight /></Button>
        </div>
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search merchants and notes" className="h-8 pl-8" aria-label="Search transactions" />
          {q && <button aria-label="Clear search" onClick={() => setQ('')} className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>}
        </div>
        <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="h-8 w-[160px]">
          <option value="">All categories</option>
          {(money.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Select>
        <Select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)} className="h-8 w-[170px]">
          <option value="">All accounts</option>
          {(money.accounts ?? []).filter((a) => !a.hidden).map((a) => <option key={a.id} value={a.id}>{a.name}{a.mask ? ` ••${a.mask}` : ''}</option>)}
        </Select>
        <Button size="sm" variant={review ? 'default' : 'secondary'} onClick={() => setReview(!review)} aria-pressed={review}>
          To review{toReview ? <span className="ml-0.5 rounded-full bg-background/20 px-1.5 text-[11px] tabular-nums">{toReview}</span> : null}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[12px] text-muted-foreground">
        <span>{data ? `${data.total} transaction${data.total === 1 ? '' : 's'}` : 'Loading…'}{review ? ' to review' : ` in ${monthLabel(month, { month: 'long' })}`}</span>
        <span className="flex gap-4">
          <span>Out <span className="amount font-medium text-foreground tabular-nums">{usd(out, true)}</span></span>
          <span>In <span className="amount font-medium text-ok tabular-nums">{usd(inn, true)}</span></span>
          {review && list.length > 0 && can && (
            <button className="font-medium text-foreground hover:underline" onClick={() => act(api.post('/api/money/review', { ids: list.map((t) => t.id) }), `Marked ${list.length} reviewed`, after)}>Mark these reviewed</button>
          )}
        </span>
      </div>

      {data && list.length === 0 ? (
        <Empty title={review ? 'All caught up' : 'No transactions'} icon={<CheckCheck />}>
          {review ? 'New transactions land here after each sync until you look at them.' : q || category || account ? 'Nothing matches these filters.' : 'Nothing this month yet.'}
        </Empty>
      ) : (
        <div className="surface overflow-hidden">
          {byDay.map(([day, ts]) => {
            const dayOut = ts.filter((t) => t.amount < 0 && !t.excluded).reduce((s, t) => s - t.amount, 0);
            return (
              <div key={day}>
                <div className="sticky top-0 z-[1] flex items-center justify-between border-b bg-muted/60 px-4 py-1.5 text-[12px] font-medium text-muted-foreground backdrop-blur">
                  <span>{dayLabel(day, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                  {dayOut > 0 && <span className="amount tabular-nums">{usd(dayOut, true)}</span>}
                </div>
                {ts.map((t) => (
                  <div key={t.id} onClick={() => setOpenId(t.id)}
                    className={cn('grid cursor-pointer grid-cols-[8px_30px_minmax(0,1fr)_auto] items-center gap-x-3 border-b px-4 py-2 last:border-b-0 hover:bg-accent/50 md:grid-cols-[8px_30px_minmax(0,1fr)_170px_170px_120px]',
                      t.excluded && 'opacity-60')}>
                    <span aria-label={t.reviewed ? undefined : 'Not reviewed'} className={cn('size-2 rounded-full', t.reviewed ? 'bg-transparent' : 'bg-primary')} />
                    <CategoryIcon id={t.category} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="private truncate text-[13.5px] font-medium">{t.name}</span>
                        {t.recurring && <Repeat aria-label="Recurring" className="size-3 shrink-0 text-muted-foreground" />}
                        {t.pending && <span className="shrink-0 rounded bg-muted px-1.5 text-[10.5px] text-muted-foreground">Pending</span>}
                      </span>
                      <span className="block truncate text-[11.5px] text-muted-foreground">
                        <span className="md:hidden">{labelOf(money.categories, t.category)} · {t.accountName}</span>
                        {t.note && <span className="private hidden md:inline">{t.note}</span>}
                        {t.excluded && <span className="hidden md:inline">{t.note ? ' · ' : ''}Left out</span>}
                      </span>
                    </span>
                    <span className="hidden md:block" onClick={(e) => e.stopPropagation()}>
                      <Select aria-label={`Category for ${t.name}`} value={t.category} disabled={!can} onChange={(e) => quick(t, e.target.value)} className="h-7 w-full text-[12.5px]">
                        {(money.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                      </Select>
                    </span>
                    <span className="hidden truncate text-[12.5px] text-muted-foreground md:block">{t.accountName}</span>
                    <TxnAmount amount={t.amount} className="text-right text-[13.5px] font-medium" />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
      <Detail t={list.find((t) => t.id === openId) ?? null} money={money} onClose={() => setOpenId(null)} after={after} />
    </div>
  );
}
