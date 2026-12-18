import type * as React from 'react';
import { ArrowLeftRight, Copy, Landmark, LayoutDashboard, LineChart, PiggyBank, Plug, Receipt, RefreshCw, Repeat } from 'lucide-react';
import { api, usePoll, type Money } from '@/lib/api';
import { navigate } from '@/lib/router';
import { canAct, isOwner, useMe } from '@/lib/me';
import { Button } from '@/components/ui/button';
import { act, Empty, PageHeader, Tag } from '@/components/common';
import { PageTabs, TabPages, useTab, type TabDef } from '@/components/tabs';
import { Overview } from './money/Overview';
import { Transactions } from './money/Transactions';
import { Budgets } from './money/Budgets';
import { Recurring } from './money/Recurring';
import { Accounts, Investments } from './money/Accounts';
import { Cashflow } from './money/Cashflow';
import { copyPrompt, Sources } from './money/Sources';
import { ago, isFile, sourceLabel } from './money/shared';

const WIDTH = 'max-w-[1200px]';

// The sources that sync and are on (imported files aren't a sync).
const onSources = (m: Money) => (m.sources ?? []).filter((s) => s.on && !isFile(s.id)).map((s) => s.id);

function Sync({ money, refresh }: { money: Money; refresh: () => void }) {
  const on = onSources(money);
  if (on.includes('copilot')) {
    return (
      <Button size="sm" variant="ghost" disabled={money.running} onClick={() => act(api.post('/api/money/refresh'), 'Reading Copilot Money', refresh)}>
        <RefreshCw className={money.running ? 'animate-spin' : ''} /> {money.running ? 'Syncing…' : 'Sync'}
      </Button>
    );
  }
  if (on.includes('claude') && money.prompt) return <Button size="sm" variant="ghost" onClick={() => copyPrompt(money)}><Copy /> Copy sync prompt</Button>;
  return null;
}

export function MoneyPage() {
  const me = useMe();
  const { data, error, refresh } = usePoll<Money>('/api/money', 30000);
  const ov = data?.overview;
  const invest = (data?.accounts ?? []).some((a) => a.kind === 'investment' && !a.hidden) || (data?.holdings?.length ?? 0) > 0;
  const tabs: TabDef[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'transactions', label: 'Transactions', icon: Receipt, count: ov?.toReview || undefined },
    { id: 'budgets', label: 'Budgets', icon: PiggyBank },
    { id: 'recurring', label: 'Recurring', icon: Repeat },
    { id: 'accounts', label: 'Accounts', icon: Landmark },
    ...(invest ? [{ id: 'investments', label: 'Investments', icon: LineChart }] : []),
    { id: 'cashflow', label: 'Cash flow', icon: ArrowLeftRight },
    { id: 'sources', label: 'Sources', icon: Plug },
  ];
  const tab = useTab('/money', tabs);
  const names = data ? onSources(data).map(sourceLabel) : [];
  const sub = !data ? undefined : data.syncedAt ? `Synced ${ago(data.syncedAt)}${names.length ? ` · ${names.join(' and ')}` : ''}` : names.length ? `From ${names.join(' and ')}` : 'No source on';
  const ready = Boolean(data?.on && !data.empty);
  const page = (body: React.ReactNode) => <div className="scrollbar-thin flex-1 overflow-y-auto"><div className={`mx-auto ${WIDTH} px-4 pt-5 pb-12 md:px-8 md:pt-6`}>{body}</div></div>;
  return (
    <>
      <PageHeader title="Money" sub={sub}>
        <Tag area="money" />
        {ready && data && canAct(me, 'money') && <Sync money={data} refresh={refresh} />}
      </PageHeader>
      {!data ? page(<div className="py-20 text-center text-muted-foreground">{error ? `Cannot load: ${error}` : 'Loading…'}</div>)
        : !data.on ? page(
          <Empty icon={<Landmark />} title="Money is off">
            {isOwner(me) ? <>Turn it on in <button className="underline" onClick={() => navigate('/settings/privacy')}>Settings, under Privacy</button>.</> : 'Ask the owner to turn it on.'}
          </Empty>,
        ) : data.empty ? page(
          <div className="space-y-5">
            <div className="max-w-[640px]">
              <h2 className="text-[20px] font-semibold tracking-tight">Bring your money in</h2>
              <p className="mt-1 text-[13px] leading-[1.6] text-muted-foreground">Pick where your numbers come from. You can use more than one: Marshal joins the same account from different sources, so nothing counts twice.</p>
            </div>
            <Sources money={data} refresh={refresh} />
          </div>,
        ) : (
          <>
            <PageTabs base="/money" tabs={tabs} active={tab} title="Money" width={WIDTH} />
            <TabPages active={tab} width={WIDTH} pages={{
              overview: () => <Overview money={data} refresh={refresh} />,
              transactions: () => <Transactions money={data} refresh={refresh} />,
              budgets: () => <Budgets money={data} refresh={refresh} />,
              recurring: () => <Recurring money={data} refresh={refresh} />,
              accounts: () => <Accounts money={data} refresh={refresh} />,
              investments: invest ? () => <Investments money={data} refresh={refresh} /> : null,
              cashflow: () => <Cashflow money={data} />,
              sources: () => <Sources money={data} refresh={refresh} />,
            }} />
          </>
        )}
    </>
  );
}
