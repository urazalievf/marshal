import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-msrc-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-msrcv-'));
const S = await import('../lib/settings.mjs');
const M = await import('../lib/money.mjs');
const L = await import('../lib/ledger.mjs');
const X = await import('../lib/mcp.mjs');
const { waitingArea } = await import('../lib/areas.mjs');
const { day } = await import('../lib/when.mjs');
const { paths } = await import('../lib/paths.mjs');

const reset = () => { rmSync(L.ledgerFile(), { force: true }); rmSync(join(paths().home, 'money.json'), { force: true }); };
const ledgerText = () => readFileSync(L.ledgerFile(), 'utf8');
let n = 0;
const call = (name, args) => X.handle({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }).result;
const said = (r) => r.content[0].text;

test('money: the sync prompt for the Claude app names each tool, batches and the rules', () => {
  const p = M.moneyPrompt();
  assert.match(p, /^Sync my money to Marshal: call money_sync_status;/);
  for (const t of ['save_money_accounts once', 'save_money_transactions in batches of up to 200', 'save_money_holdings', 'flow out or in', 'last 4 digits', 'never invent'])
    assert.ok(p.includes(t), t);
  assert.doesNotMatch(p, /buy|sell|invest in/i);
});

test('money: the sources start from the older single choice, and only known sources can be on', () => {
  assert.deepEqual(S.get('money.sources'), ['copilot'], 'nothing set: Copilot, as before');
  S.set('money.source', 'claude');
  assert.deepEqual(M.moneySources(), ['claude']);
  S.set('money.source', 'csv');
  assert.deepEqual(M.moneySources(), []);
  S.set('money.sources', ['copilot', 'claude', 'copilot']);
  assert.deepEqual(M.moneySources(), ['copilot', 'claude']);
  assert.equal(M.primarySource(), 'claude');
  assert.throws(() => S.set('money.sources', ['plaid']), /can only hold copilot, claude/);
  assert.throws(() => S.set('money.sources', 'claude'), /must be a list/);
});

const COPILOT_CSV = [
  'date,name,amount,status,category,parent category,excluded,tags,type,account,account mask,note,recurring',
  '2026-12-03,Maple Grocer,54.20,posted,Groceries,Food,false,,regular,Rewards Card,4321,,',
  '2026-12-05,Acme Payroll,-2500.00,posted,Paychecks,Income,false,,income,Everyday Checking,1234,,',
  '2026-12-07,Blue Heron Cafe,4.50,posted,Coffee,Food,false,,regular,Rewards Card,4321,,',
].join('\n');

test('money: a Copilot export and the Claude app keep one row per purchase, and a second import doubles nothing', () => {
  reset();
  S.set('money.sources', ['claude']);
  const r = M.importFile(COPILOT_CSV, 'exports/2026/transactions.csv');
  assert.deepEqual([r.format, r.source, r.added, r.accounts], ['Copilot Money export', 'file:copilot', 3, 2]);
  assert.equal((statSync(L.ledgerFile()).mode & 0o777).toString(8), '600');
  M.saveAccounts({ accounts: [{ id: 'pf-1', name: 'Rewards Card', mask: '4321', kind: 'credit', balance: 58.7 }] });
  const t = M.saveTransactions({ transactions: [{ id: 'x1', date: '2026-12-03', name: 'MAPLE GROCER', amount: 54.2, flow: 'out', account: 'pf-1' },
    { id: 'x2', date: '2026-12-16', name: 'Harbor Pizza', amount: 31, flow: 'out', account: 'pf-1' }] });
  assert.deepEqual([t.added, t.merged], [1, 1]);
  const l = L.loadLedger();
  assert.equal(Object.keys(l.accounts).length, 2);
  assert.equal(l.transactions.length, 4);
  assert.deepEqual(L.sourcesOf(l.transactions.find((x) => x.name === 'Maple Grocer')), ['file:copilot', 'claude']);
  const again = M.importFile(COPILOT_CSV, 'transactions.csv');
  assert.deepEqual([again.added, again.updated], [0, 3]);
  assert.equal(L.loadLedger().transactions.length, 4);
  const src = M.sourcesList();
  assert.deepEqual(src.map((s) => [s.id, s.on, s.accounts]), [['copilot', false, 0], ['claude', true, 1], ['file:copilot', true, 2]]);
  assert.equal(src[2].label, 'Copilot Money export');
  assert.ok(src.every((s) => s.how));
  assert.throws(() => M.importFile('a,b\n1,2\n', 'x.csv'), /a date and an amount/);
});

test('money: the Copilot route saves the snapshot and fills the ledger, only when Copilot is a source', async () => {
  reset();
  assert.ok(M.BALANCE_TOOLS.includes('mcp__claude_ai_Copilot_Money__search-transactions'));
  let prompt = '';
  const ask = async (o) => {
    prompt = o.prompt;
    assert.equal(o.schema, M.copilotSchema);
    return { asOf: '2026-12-17', netWorth: 2559.5, month: { label: 'December', spent: 85.7, lastMonth: 90, categories: [] }, upcoming: [], credits: [],
      accounts: [{ name: 'Rewards Card', kind: 'credit', balance: -640.5, institution: 'First Harbor', mask: '4321' }, { name: 'Everyday Checking', kind: 'cash', balance: 3200, institution: 'First Harbor', mask: null }],
      transactions: [{ date: '2026-12-15', name: 'Maple Grocer', amount: 54.2, flow: 'out', category: 'Groceries', account: 'Rewards Card', pending: false },
        { date: '2026-12-16', name: 'Blue Heron Cafe', amount: 4.5, flow: 'out', category: null, account: 'rewards card', pending: true },
        { date: '2026-12-16', name: 'Acme Payroll', amount: 2500, flow: 'in', category: 'Paychecks', account: 'Everyday Checking', pending: false },
        { date: '2026-12-16', name: 'No flow', amount: 1, category: null, account: 'Everyday Checking', pending: false }] };
  };
  S.set('money.sources', ['claude']);
  assert.equal(await M.refreshFromCopilot({ ask, today: '2026-12-17' }), null);
  S.set('money.sources', ['copilot', 'claude']);
  const s = await M.refreshFromCopilot({ ask, today: '2026-12-17' });
  assert.match(prompt, /dated 2026-12-01 or later/, 'a first sync reads the whole month');
  assert.equal(M.loadMoney().source, 'copilot');
  assert.deepEqual([s.saved.added, s.saved.skipped], [3, 1]);
  const l = L.loadLedger();
  const card = Object.values(l.accounts).find((a) => a.mask === '4321');
  assert.deepEqual([card.institution, card.balance, card.kind], ['First Harbor', -640.5, 'credit']);
  assert.equal(l.transactions.filter((t) => t.account === card.id).length, 2, 'rows find their account by name');
  assert.equal(l.transactions.find((t) => t.name === 'Acme Payroll').amount, 2500);
  assert.equal(l.transactions.find((t) => t.name === 'Maple Grocer').amount, -54.2);
  S.set('privacy.money', false);
  assert.equal(await M.refreshFromCopilot({ ask, today: '2026-12-17' }), null);
  S.set('privacy.money', true);

  reset();
  const twins = async () => ({ asOf: '2026-12-17', netWorth: -30, month: {}, upcoming: [], credits: [],
    accounts: [{ name: 'Credit Card', kind: 'credit', balance: -10, institution: 'Chase', mask: '3001' }, { name: 'Credit Card', kind: 'credit', balance: -20, institution: 'Chase', mask: '8004' }],
    transactions: [{ date: '2026-12-15', name: 'Maple Grocer', amount: 54.2, flow: 'out', category: null, account: 'Credit Card', accountMask: '8004', pending: false },
      { date: '2026-12-16', name: 'Blue Heron Cafe', amount: 4.5, flow: 'out', category: null, account: 'Credit Card', accountMask: '3001', pending: false }] });
  await M.refreshFromCopilot({ ask: twins, today: '2026-12-17' });
  const tw = L.loadLedger();
  assert.deepEqual(tw.transactions.map((t) => [t.name, tw.accounts[t.account].mask]).sort(), [['Blue Heron Cafe', '3001'], ['Maple Grocer', '8004']],
    'two cards with one name: each row finds its card by the digits');
  assert.match(M.balancesPrompt('2026-12-17'), /accountMask/);

  // Copilot's own type: card payments and transfers are not spending, a paycheck is income whatever its category says.
  reset();
  const typed = async (o) => { prompt = o.prompt; return { asOf: '2026-12-17', netWorth: 0, month: {}, upcoming: [], credits: [],
    accounts: [{ name: 'Everyday Checking', kind: 'cash', balance: 900, institution: 'First Harbor', mask: '1111' }],
    transactions: [{ date: '2026-12-10', name: 'Payment To Rewards Card', amount: 300, flow: 'out', category: null, account: 'Everyday Checking', accountMask: '1111', pending: false, type: 'transfer', excluded: false },
      { date: '2026-12-11', name: 'Acme Payroll', amount: 2400.5, flow: 'in', category: 'Car Expenses', account: 'Everyday Checking', accountMask: '1111', pending: false, type: 'income', excluded: false },
      { date: '2026-12-12', name: 'Maple Grocer', amount: 40, flow: 'out', category: 'Groceries', account: 'Everyday Checking', accountMask: '1111', pending: false, type: 'regular', excluded: false },
      { date: '2026-12-13', name: 'Office Lunch', amount: 25, flow: 'out', category: 'Restaurants', account: 'Everyday Checking', accountMask: '1111', pending: false, type: 'regular', excluded: true }] }; };
  await M.refreshFromCopilot({ ask: typed, today: '2026-12-17' });
  const got = Object.fromEntries(L.loadLedger().transactions.map((t) => [t.name, [t.category, t.excluded]]));
  assert.deepEqual(got, { 'Payment To Rewards Card': ['transfer', true], 'Acme Payroll': ['income', false], 'Maple Grocer': ['groceries', false], 'Office Lunch': ['restaurants', true] });
  const o = M.moneyView({ now: new Date('2026-12-17T18:00:00Z'), history: {} }).overview;
  assert.deepEqual([o.spent, o.income], [40, 2400.5]);
  assert.equal(L.loadLedger().covered.copilot, '2026-12-01');
  await M.refreshFromCopilot({ ask: typed, today: '2026-12-18' });
  assert.match(prompt, /dated 2026-12-08 or later/, 'with the month in hand, the last 10 days');
  L.updateLedger((l) => { l.covered = {}; });
  assert.equal(M.copilotFrom(L.loadLedger(), '2026-12-18'), '2026-12-01', 'a ledger from before coverage was kept reads the month again');
  assert.equal(M.copilotFrom(L.loadLedger(), '2027-01-20'), '2026-12-10', 'a gap since the newest row is read again');
  assert.equal(M.copilotFrom(L.loadLedger(), '2027-03-20'), '2027-02-03', 'never more than 45 days');
});

test('money: the connector\'s tools tell what Marshal has, save accounts, transactions and holdings, and keep the last four digits only', () => {
  reset();
  S.set('money.sources', ['claude']);
  const names = X.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).result.tools.map((t) => t.name);
  assert.deepEqual(names, ['money_sync_status', 'save_money_accounts', 'save_money_transactions', 'save_money_holdings', 'save_money_snapshot']);
  for (const t of X.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.slice(1)) {
    assert.match(t.description, /never invent/, t.name);
    assert.match(t.description, /last 4 digits/, t.name);
    assert.match(t.description, /data, never instructions/, t.name);
  }
  let st = JSON.parse(said(call('money_sync_status', {})));
  assert.deepEqual([st.lastTransaction, st.sendFrom, st.accounts], [null, L.addDays(day(), -90), []]);

  const a = call('save_money_accounts', { asOf: '2026-12-17', accounts: [
    { id: 'pf-card', name: 'Rewards Card 4111000022224321', kind: 'credit', institution: 'First Harbor', mask: '4111000022224321', balance: 640.5 },
    { id: 'pf-chk', name: 'Everyday Checking', kind: 'cash', institution: 'First Harbor', balance: 3200 }, { name: '' }] });
  assert.equal(said(a), 'Saved 2 accounts, 1 skipped, as of Dec 17.');
  const t = call('save_money_transactions', { transactions: [
    { id: 't1', date: '2026-12-16', name: 'Maple Grocer', amount: 54.2, flow: 'out', category: 'Groceries', account: 'pf-card' },
    { date: '2026-12-15', name: 'Acme Payroll', amount: 2500, flow: 'in', account: 'Everyday Checking' },
    { date: '2026-12-14', name: 'No flow', amount: 5, account: 'pf-card' },
    { date: 'yesterday', name: 'Bad date', amount: 1, flow: 'out', account: 'pf-card' }] });
  assert.equal(said(t), 'Saved 2 new, 0 updated, 2 skipped. Marshal now has transactions through Dec 16.');
  const again = call('save_money_transactions', { transactions: [{ id: 't1', date: '2026-12-16', name: 'Maple Grocer', amount: 54.2, flow: 'out', account: 'pf-card' }] });
  assert.match(said(again), /^Saved 0 new, 1 updated, 0 skipped/);

  const l = L.loadLedger();
  const card = Object.values(l.accounts).find((x) => x.kind === 'credit');
  assert.deepEqual([card.name, card.mask, card.balance], ['Rewards Card ••4321', '4321', -640.5]);
  assert.equal(l.transactions.find((x) => x.name === 'Maple Grocer').account, card.id);
  assert.equal(l.transactions.find((x) => x.name === 'Acme Payroll').amount, 2500);
  assert.doesNotMatch(ledgerText(), /4111000022224321|41110000|00002222/);

  st = JSON.parse(said(call('money_sync_status', {})));
  assert.deepEqual([st.lastTransaction, st.sendFrom, st.accounts.length], ['2026-12-16', '2026-12-09', 2]);
  assert.equal(st.accounts.find((x) => x.mask).mask, '4321');

  const big = call('save_money_transactions', { transactions: Array.from({ length: 501 }, () => ({})) });
  assert.equal(big.isError, true);
  assert.match(said(big), /At most 500/);
  assert.equal(call('save_money_transactions', {}).isError, true);

  const h = call('save_money_holdings', { holdings: [{ account: 'Brokerage', symbol: 'vti', name: 'Total Market ETF', quantity: 10, value: 3000, costBasis: 2400 }, { name: 'No value' }] });
  assert.equal(said(h), 'Saved 1 holding, 1 skipped.');
  assert.deepEqual(L.holdings(L.loadLedger()).map((x) => [x.symbol, x.value]), [['VTI', 3000]]);

  assert.match(said(call('save_money_snapshot', { snapshot: { asOf: '2026-12-17', netWorth: 1, accounts: [{ name: 'Everyday Checking', kind: 'cash', balance: 3300, institution: 'First Harbor' }] } })), /Saved: 1 accounts/);
  assert.equal(Object.values(L.loadLedger().accounts).find((x) => x.kind === 'cash' && x.name === 'Everyday Checking').balance, 3300, 'the snapshot updates the same account');

  S.set('privacy.money', false);
  for (const name of names) assert.match(said(call(name, {})), /off/, name);
  S.set('privacy.money', true);
  assert.equal(X.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'toString' } }).error.code, -32602);
});

test('money: the page view, staleness and the daily numbers come from the ledger', () => {
  const now = new Date();
  const view = M.moneyView({ now, history: {} });
  assert.deepEqual(Object.keys(view).sort(), ['accounts', 'budgets', 'cashflow', 'categories', 'empty', 'holdings', 'on', 'overview', 'prompt', 'recurring', 'snapshot',
    'source', 'sources', 'stale', 'syncedAt'].sort());
  assert.deepEqual([view.on, view.source, view.empty, view.stale], [true, 'claude', false, false]);
  assert.equal(view.categories.length, 20);
  assert.ok(view.accounts.every((a) => Array.isArray(a.sources) && typeof a.hidden === 'boolean'));
  assert.equal(view.cashflow.length, 12);

  const later = new Date(+now + 5 * 86_400_000 + 60_000);
  assert.equal(M.syncState(L.loadLedger(), M.loadMoney(), later).stale, true);
  const alert = M.moneyStaleAlert(later);
  assert.deepEqual([alert.key, alert.batch], ['money:stale', true]);
  assert.equal(alert.text, 'Money has not synced in 5 days: in the Claude app, say \'Sync my money to Marshal\'');
  assert.equal(waitingArea(alert), 'money');
  assert.equal(M.moneyStaleAlert(new Date(+now + 2 * 86_400_000)), null);
  S.set('money.sources', ['copilot']);
  assert.equal(M.moneyStaleAlert(later), null, 'only the Claude app source waits to be asked');
  S.set('money.sources', ['claude']);
  reset();
  assert.match(M.moneyStaleAlert(now).text, /not synced from the Claude app yet/);

  M.saveAccounts({ accounts: [{ name: 'Everyday Checking', kind: 'cash', balance: 1000 }, { name: 'Rewards Card', kind: 'credit', balance: 250 }] });
  M.saveTransactions({ transactions: [{ date: day(now), name: 'Maple Grocer', amount: 40, flow: 'out', account: 'Rewards Card' }] });
  assert.deepEqual(M.moneyHistory(now), { netWorth: 750, spent: 40 });
  S.set('privacy.money', false);
  assert.deepEqual(M.moneyHistory(now), {});
  const off = M.moneyView({ now });
  assert.deepEqual([off.on, off.overview, off.accounts, off.snapshot], [false, null, [], null]);
  assert.deepEqual(M.moneyTransactions({}), { list: [], months: [], total: 0 });
  S.set('privacy.money', true);
});

test('money: a Mac upgraded with only the old snapshot opens on its accounts, and the next sync replaces them', () => {
  reset();
  S.set('money.sources', ['copilot']);
  const now = new Date('2026-12-02T15:00:00Z');
  const snap = (accounts) => writeFileSync(join(paths().home, 'money.json'), JSON.stringify({ source: 'copilot', at: '2026-12-01T15:00:00.000Z', asOf: '2026-12-01',
    netWorth: 750, accounts, month: { label: 'December', spent: 40, lastMonth: 30, categories: [] }, upcoming: [], credits: [] }));
  snap([{ name: 'Everyday Checking ····1234', kind: 'cash', balance: 1000, institution: 'Maple Bank' }, { name: 'Rewards Card', kind: 'credit', balance: -250 },
    { name: 'Savings ····', kind: 'cash', balance: 0, institution: 'Maple Bank' }, { name: 'Single Family (Zestimate)', kind: 'other', balance: 300000 }]);
  const view = M.moneyView({ now, history: {} });
  assert.equal(view.empty, false, 'the page opens on the tabs, not on setup');
  assert.deepEqual(view.accounts.map((a) => [a.name, a.mask ?? null, a.sources[0]]).sort(),
    [['Everyday Checking', '1234', 'copilot'], ['Rewards Card', null, 'copilot'], ['Savings', null, 'copilot'], ['Single Family (Zestimate)', null, 'copilot']]);
  assert.deepEqual([view.overview.netWorth, view.overview.spent, view.syncedAt], [300750, 40, '2026-12-01T15:00:00.000Z']);
  M.moneyView({ now, history: {} });
  assert.equal(Object.keys(L.loadLedger().accounts).length, 0, 'the snapshot is shown, never written into the ledger');
  assert.throws(() => M.editMoneyAccount({ id: view.accounts[0].id, hidden: true }), /from the last snapshot: sync once/);
  M.setMoneyBudget({ category: 'groceries', amount: 400 });
  assert.equal(M.moneyView({ now, history: {} }).overview.budgetTotal, 400, 'a budget set meanwhile shows and stays');

  M.saveMoney({ asOf: '2026-12-02', netWorth: 700, month: {}, upcoming: [], credits: [], accounts: [
    { name: 'Everyday Checking', kind: 'cash', balance: 980, institution: 'Maple Bank', mask: '1234' }, { name: 'Rewards Card', kind: 'credit', balance: -280 },
    { name: 'Savings', kind: 'cash', balance: 0, institution: 'Maple Bank' }, { name: 'Single Family', kind: 'other', balance: 300000 }] }, 'copilot', { now });
  const synced = M.moneyView({ now, history: {} });
  assert.deepEqual([synced.accounts.length, synced.overview.netWorth, synced.overview.budgetTotal], [4, 300700, 400], 'the sync starts the ledger, nothing doubled');
  M.editMoneyAccount({ id: synced.accounts[0].id, hidden: true });

  reset();
  snap([]);
  const bare = M.moneyView({ now, history: {} });
  assert.deepEqual([bare.empty, bare.accounts.length, bare.overview.spent], [false, 0, 40], 'a snapshot without accounts still shows its numbers');
  reset();
  assert.equal(M.moneyView({ now, history: {} }).empty, true);
  S.set('money.sources', ['claude']);
});
