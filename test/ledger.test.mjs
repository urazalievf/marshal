import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-ledger-'));
const L = await import('../lib/ledger.mjs');

const TODAY = '2026-12-17';
const NOW = '2026-12-17T15:00:00.000Z';
const feed = (l, source, part, now = NOW) => L.ingest(l, { source, now, today: TODAY, ...part });
const CHECKING = 'Everyday Checking';
const row = (date, name, amount, more = {}) => ({ date, name, amount, account: CHECKING, ...more });
const named = (l, name) => l.transactions.filter((t) => t.name === name);

// ---------- categories ----------

test('ledger: categories come from rules, then the source, then the merchant', () => {
  const c = (name, srcCategory, amount = -10, rules = [], kind) => L.categorize({ name, srcCategory, amount, kind }, rules);
  // Plaid's personal finance categories
  assert.equal(c('X', 'FOOD_AND_DRINK_COFFEE'), 'coffee');
  assert.equal(c('X', 'FOOD_AND_DRINK_RESTAURANT'), 'restaurants');
  assert.equal(c('X', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'), 'transfer');
  assert.equal(c('X', 'INCOME_WAGES', 2500), 'income');
  assert.equal(c('X', 'RENT_AND_UTILITIES_RENT'), 'housing');
  assert.equal(c('X', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY'), 'utilities');
  // names other apps use
  assert.equal(c('X', 'Groceries'), 'groceries');
  assert.equal(c('X', 'Restaurants & Bars'), 'restaurants');
  assert.equal(c('X', 'Coffee Shops'), 'coffee');
  assert.equal(c('X', 'Internal Transfers'), 'transfer');
  assert.equal(c('X', 'Credit Card Payment'), 'transfer');
  assert.equal(c('X', 'Paychecks', 2500), 'income');
  assert.equal(c('X', 'Everyday: Groceries'), 'groceries');
  // a rule beats the source
  assert.equal(c('Blue Heron Cafe', 'Coffee', -10, [{ merchant: 'blue heron cafe', category: 'restaurants' }]), 'restaurants');
  // no category: the merchant's name, then money in or out
  assert.equal(c('Trader Joe\'s', ''), 'groceries');
  assert.equal(c('Lakeside Power Autopay', ''), 'utilities');
  assert.equal(c('Autopay Payment - Thank You', '', 500), 'transfer');
  assert.equal(c('Pinecrest Widgets', ''), 'other');
  assert.equal(c('Pinecrest Widgets', '', 40), 'income');
  assert.equal(c('Pinecrest Widgets', '', 40, [], 'credit'), 'other', 'a refund on a card is not income');
});

test('ledger: names are cleaned and account numbers keep only the last four digits', () => {
  assert.equal(L.cleanName('SQ *BLUE HERON CAFE #1234 PORTLAND'), 'Blue Heron Cafe Portland');
  assert.equal(L.cleanName('POS PURCHASE MAPLE GROCER 0042'), 'Maple Grocer');
  assert.equal(L.clean('Checking 1234567890'), 'Checking ••7890');
  assert.equal(L.maskOf('XXXX-XXXX-4321'), '4321');
  assert.ok(L.similarNames('Pinecrest Market', 'PINECREST MARKET #22'));
  assert.ok(!L.similarNames('Pinecrest Market', 'Maple Grocer'));
});

// ---------- merging ----------

test('ledger: a row sent again is updated in place, and a posted row replaces its pending one', () => {
  const l = L.emptyLedger();
  feed(l, 'claude', { transactions: [row('2026-12-10', 'Maple Grocer', -42.5, { id: 't1' })] });
  let c = feed(l, 'claude', { transactions: [row('2026-12-10', 'Maple Grocer', -45, { id: 't1' })] });
  assert.deepEqual([c.added, c.updated], [0, 1]);
  assert.equal(l.transactions.length, 1);
  assert.equal(l.transactions[0].amount, -45);
  assert.equal(l.transactions[0].reviewed, false, 'new rows start unreviewed');

  feed(l, 'claude', { transactions: [row('2026-12-12', 'Blue Heron Cafe', -20, { id: 'p1', pending: true })] });
  c = feed(l, 'claude', { transactions: [row('2026-12-14', 'BLUE HERON CAFE', -23.5, { id: 'q9' })] });
  assert.equal(c.updated, 1);
  const [t] = named(l, 'Blue Heron Cafe');
  assert.equal(named(l, 'Blue Heron Cafe').length, 1);
  assert.deepEqual([t.pending, t.amount, t.date], [false, -23.5, '2026-12-14']);
  assert.deepEqual(t.ids, ['claude#p1', 'claude#q9']);
});

test('ledger: what the person changes survives the next sync', () => {
  const l = L.emptyLedger();
  feed(l, 'claude', { transactions: [row('2026-12-12', 'Blue Heron Cafe', -18, { id: 'a', category: 'Coffee' }), row('2026-11-12', 'Blue Heron Cafe', -9, { id: 'b' })] });
  const t = l.transactions.find((x) => x.id === 'claude#a');
  assert.equal(t.category, 'coffee');
  assert.equal(L.editTransaction(l, { id: t.id, category: 'restaurants', note: 'Team lunch', reviewed: true }), 1);
  assert.equal(L.editTransaction(l, { id: 'claude#b', excluded: true }), 1);
  feed(l, 'claude', { transactions: [row('2026-12-12', 'Blue Heron Cafe', -18, { id: 'a', category: 'Coffee' }), row('2026-11-12', 'Blue Heron Cafe', -9, { id: 'b' })] });
  assert.deepEqual([t.category, t.note, t.reviewed], ['restaurants', 'Team lunch', true]);
  assert.equal(l.transactions.find((x) => x.id === 'claude#b').excluded, true);
  // "Always": a rule for the merchant, the other rows follow, and so do new ones
  assert.equal(L.editTransaction(l, { id: 'claude#b', category: 'coffee', always: true }), 1, 'the other row was changed by hand, so it stays');
  assert.deepEqual(l.rules, [{ merchant: 'blue heron cafe', category: 'coffee' }]);
  feed(l, 'claude', { transactions: [row('2026-12-15', 'Blue Heron Cafe', -6, { id: 'c', category: 'Restaurants' })] });
  assert.equal(l.transactions.find((x) => x.id === 'claude#c').category, 'coffee');
  assert.throws(() => L.editTransaction(l, { id: 'nope', category: 'coffee' }), /No such transaction/);
  assert.throws(() => L.editTransaction(l, { id: t.id, category: 'yachts' }), /No such category/);
  assert.equal(L.markReviewed(l, ['claude#c']), 1);
  assert.equal(L.markReviewed(l, 'all'), 1);
  assert.equal(L.markReviewed(l, 'all'), 0);
});

// ---------- several sources ----------

test('ledger: the same card from Copilot and the Claude app is one account, and the same purchase one row', () => {
  const l = L.emptyLedger();
  const card = { name: 'Sapphire Card', institution: 'Chase', mask: '4321' };
  feed(l, 'copilot', { accounts: [{ ...card, kind: 'credit', balance: -500 }], transactions: [{ date: '2026-12-08', name: 'Pinecrest Market', amount: -61.2, account: card, category: 'Groceries' }] },
    '2026-12-17T12:00:00.000Z');
  const c = feed(l, 'claude', { accounts: [{ id: 'acc-9', name: 'CHASE SAPPHIRE', institution: 'Chase', mask: '4321', kind: 'credit', balance: 510 }],
    transactions: [{ id: 'tx-1', date: '2026-12-09', name: 'PINECREST MARKET #22', amount: -61.2, account: 'acc-9' }] }, '2026-12-17T13:00:00.000Z');
  assert.deepEqual([c.added, c.merged], [0, 1]);
  const accts = Object.values(l.accounts);
  assert.equal(accts.length, 1);
  assert.deepEqual(accts[0].sources, ['copilot', 'claude']);
  assert.equal(accts[0].balance, -510, 'the newest balance, as owed');
  assert.equal(l.transactions.length, 1);
  assert.deepEqual(L.sourcesOf(l.transactions[0]), ['copilot', 'claude']);
  assert.equal(l.transactions[0].category, 'groceries');

  // Two real $5 coffees on one day from one source stay two.
  feed(l, 'claude', { transactions: [{ id: 'c1', date: '2026-12-10', name: 'Blue Heron Cafe', amount: -5, account: 'acc-9' },
    { id: 'c2', date: '2026-12-10', name: 'Blue Heron Cafe', amount: -5, account: 'acc-9' }] });
  assert.equal(named(l, 'Blue Heron Cafe').length, 2);
  // ...and the same two from a file with no ids fold into those two, not four.
  const f = feed(l, 'file:csv', { transactions: [1, 2].map(() => ({ date: '2026-12-11', name: 'BLUE HERON CAFE', amount: -5, account: card })) });
  assert.deepEqual([f.added, f.merged], [0, 2]);
  assert.equal(named(l, 'Blue Heron Cafe').length, 2);
  // the same file again changes nothing
  const again = feed(l, 'file:csv', { transactions: [1, 2].map(() => ({ date: '2026-12-11', name: 'BLUE HERON CAFE', amount: -5, account: card })) });
  assert.deepEqual([again.added, again.updated], [0, 2]);
  assert.equal(named(l, 'Blue Heron Cafe').length, 2);
  // A pending row and its posted twin from another source, a tip apart, are one row too.
  feed(l, 'copilot', { transactions: [{ date: '2026-12-13', name: 'Harbor Pizza', amount: -40, account: card, pending: true }] });
  feed(l, 'claude', { transactions: [{ id: 'z', date: '2026-12-14', name: 'HARBOR PIZZA', amount: -47, account: 'acc-9' }] });
  const pizza = named(l, 'Harbor Pizza');
  assert.equal(pizza.length, 1);
  assert.deepEqual([pizza[0].pending, pizza[0].amount], [false, -47]);
});

test('ledger: accounts without digits match by institution, kind and name; merge, split, rename and hide', () => {
  const l = L.emptyLedger();
  feed(l, 'copilot', { accounts: [{ name: CHECKING, institution: 'First Harbor Bank', kind: 'cash', balance: 1200 }] });
  feed(l, 'claude', { accounts: [{ name: 'Everyday Checking', institution: 'First Harbor', kind: 'cash', balance: 1210 }] });
  assert.equal(Object.keys(l.accounts).length, 1);
  feed(l, 'copilot', { accounts: [{ name: 'Rainy Day Savings', institution: 'First Harbor Bank', kind: 'cash', balance: 5000 }] });
  assert.equal(Object.keys(l.accounts).length, 2, 'another account at the same bank stays another account');

  feed(l, 'file:ynab', { transactions: [{ date: '2026-12-01', name: 'Lakeside Power', amount: -80, account: { name: 'Joint Checking' } }] });
  const main = Object.values(l.accounts).find((a) => a.name === CHECKING);
  const ynab = Object.values(l.accounts).find((a) => a.name === 'Joint Checking');
  assert.equal(ynab.balance, null, 'an account known only from its transactions has no balance');
  L.editAccount(l, { id: main.id, merge: ynab.id });
  assert.equal(l.accounts[ynab.id], undefined);
  assert.deepEqual(main.sources, ['copilot', 'claude', 'file:ynab']);
  assert.equal(named(l, 'Lakeside Power')[0].account, main.id);
  // the next import goes straight to the merged account
  feed(l, 'file:ynab', { transactions: [{ date: '2026-12-05', name: 'Maple Grocer', amount: -30, account: { name: 'Joint Checking' } }] });
  assert.equal(named(l, 'Maple Grocer')[0].account, main.id);
  assert.equal(Object.keys(l.accounts).length, 2);

  L.editAccount(l, { id: main.id, split: { source: 'file:ynab' } }, NOW);
  assert.equal(Object.keys(l.accounts).length, 3);
  assert.deepEqual(main.sources, ['copilot', 'claude']);
  assert.notEqual(named(l, 'Maple Grocer')[0].account, main.id);
  assert.throws(() => L.editAccount(l, { id: main.id, split: { source: 'file:ynab' } }), /only one source/);

  L.editAccount(l, { id: main.id, name: 'Bills account', hidden: true });
  feed(l, 'copilot', { accounts: [{ name: CHECKING, institution: 'First Harbor Bank', kind: 'cash', balance: 1300 }] });
  const shown = L.accounts(l, TODAY).find((a) => a.id === main.id);
  assert.deepEqual([shown.name, shown.hidden, shown.balance], ['Bills account', true, 1300]);
  assert.equal(L.netWorthOf(l), 5000, 'a hidden account is left out of net worth');
  assert.throws(() => L.editAccount(l, { id: main.id, kind: 'yacht' }), /No such kind/);
  assert.throws(() => L.editAccount(l, { id: main.id, merge: main.id }), /another account/);
});

// ---------- what the page shows ----------

function household() {
  const l = L.emptyLedger();
  feed(l, 'claude', { accounts: [{ name: CHECKING, institution: 'First Harbor', kind: 'cash', balance: 3200 }, { name: 'Rewards Card', institution: 'First Harbor', mask: '4321', kind: 'credit', balance: 640 }],
    transactions: [
      ...['2026-09-03', '2026-10-03', '2026-11-03', '2026-12-03'].map((d) => row(d, 'Streamly', -15.99, { category: 'Subscriptions' })),
      ...['2026-09-20', '2026-10-20', '2026-11-20'].map((d) => row(d, 'Northwind Fitness', -40)),
      ...['2025-01-20', '2026-01-20'].map((d) => row(d, 'Cloud Vault Storage', -99)),
      ...['2026-10-01', '2026-10-15', '2026-10-29', '2026-11-12', '2026-11-26', '2026-12-10'].map((d) => row(d, 'Acme Payroll', 2500)),
      ...['2026-12-01', '2026-12-04', '2026-12-15'].map((d) => row(d, 'Pinecrest Market', -50, { category: 'Groceries' })),
      ...[['2026-10-05', 50], ['2026-11-05', 120], ['2026-12-05', 60]].map(([d, a]) => row(d, 'Lakeside Power', -a)),
      row('2026-11-04', 'Pinecrest Market', -70, { category: 'Groceries' }),
      row('2026-11-10', 'Harbor Pizza', -90, { category: 'Restaurants' }),
      row('2026-12-09', 'Harbor Pizza', -110, { category: 'Restaurants' }),
      row('2026-12-11', 'Blue Heron Cafe', -50, { category: 'Coffee' }),
      row('2026-12-12', 'Payment to Rewards Card', -400, { category: 'Credit Card Payment' }),
    ] });
  return l;
}

test('ledger: recurring finds steady monthly, yearly and every-2-weeks rows and leaves out the rest', () => {
  const l = household();
  const r = L.recurring(l, TODAY);
  const by = Object.fromEntries(r.map((x) => [x.name, x]));
  assert.deepEqual([by.Streamly.every, by.Streamly.next, by.Streamly.amount, by.Streamly.active, by.Streamly.flow], ['month', '2027-01-03', 15.99, true, 'out']);
  assert.equal(by.Streamly.history.length, 4);
  assert.deepEqual([by['Cloud Vault Storage'].every, by['Cloud Vault Storage'].next], ['year', '2027-01-20']);
  assert.deepEqual([by['Acme Payroll'].every, by['Acme Payroll'].flow], ['2 weeks', 'in']);
  assert.equal(by['Pinecrest Market'], undefined, 'irregular days');
  assert.equal(by['Lakeside Power'], undefined, 'amounts too far apart');
  assert.equal(by['Payment to Rewards Card'], undefined);
  L.hideRecurring(l, by.Streamly.id, true);
  assert.ok(!L.recurring(l, TODAY).some((x) => x.name === 'Streamly'));
  L.hideRecurring(l, by.Streamly.id, false);
  assert.ok(L.recurring(l, TODAY).some((x) => x.name === 'Streamly'));
});

test('ledger: budgets say under, on or over for the day of the month', () => {
  const l = household();
  L.setBudget(l, 'groceries', 400); // 17/31 of it is 219: 150 spent is under
  L.setBudget(l, 'restaurants', 200); // 110 of an expected 110 is on
  L.setBudget(l, 'coffee', 30); // 50 is over
  const b = Object.fromEntries(L.budgets(l, TODAY).map((x) => [x.id, x]));
  assert.deepEqual([b.groceries.spent, b.groceries.pace, b.groceries.lastMonth], [150, 'under', 70]);
  assert.equal(b.restaurants.pace, 'on');
  assert.equal(b.coffee.pace, 'over');
  assert.equal(b.subscriptions.pace, null);
  assert.equal(b.subscriptions.budget, null);
  assert.equal(b.restaurants.avg3, 30, 'September to November all have rows: 90 / 3');
  assert.equal(b.transfer, undefined);
  assert.throws(() => L.setBudget(l, 'income', 100), /spending categories/);
  assert.throws(() => L.setBudget(l, 'coffee', -1), /between/);
  assert.throws(() => L.setBudget(l, 'coffee', 1_000_001), /between/);
  L.setBudget(l, 'coffee', null);
  assert.equal(l.budgets.coffee, undefined);
});

test('ledger: cash flow has 12 months and leaves out transfers', () => {
  const cf = L.cashflow(household(), TODAY);
  assert.equal(cf.length, 12);
  const dec = cf.at(-1);
  assert.deepEqual([dec.month, dec.label], ['2026-12', 'Dec']);
  assert.equal(dec.income, 2500);
  assert.equal(dec.spent, 15.99 + 150 + 60 + 110 + 50, 'the card payment is not spending');
  assert.equal(dec.net, Math.round((2500 - dec.spent) * 100) / 100);
});

test('ledger: the overview paces this month against last month, day by day', () => {
  const l = household();
  L.setBudget(l, 'groceries', 400);
  feed(l, 'claude', { accounts: [{ name: CHECKING, institution: 'First Harbor', kind: 'cash', balance: 3300 }] }, '2026-12-18T12:00:00.000Z');
  l.balances['2026-12-10'] = Object.fromEntries(Object.entries(l.balances[TODAY]).map(([k, v]) => [k, v - 100]));
  const o = L.overview(l, TODAY);
  assert.deepEqual([o.month, o.label], ['2026-12', 'December']);
  assert.equal(o.pace.length, 31);
  assert.equal(o.pace[16].thisMonth, o.spent);
  assert.equal(o.pace[17].thisMonth, null);
  assert.equal(o.pace[2].thisMonth, 15.99 + 50);
  assert.equal(o.pace[29].lastMonth, o.pace[30].lastMonth, 'November has 30 days');
  assert.equal(o.lastMonthSameDay, 15.99 + 70 + 120 + 90);
  assert.equal(o.income, 2500);
  assert.equal(o.budgetTotal, 400);
  assert.equal(o.netWorth, 3300 - 640);
  assert.equal(o.netWorthTrend.length, 2);
  assert.equal(o.topCategories[0].id, 'groceries');
  assert.equal(o.topCategories[0].budget, 400);
  assert.ok(o.toReview > 0);
  assert.ok(o.upcoming.some((u) => u.name === 'Northwind Fitness' && u.due === '2026-12-20'));
});

test('ledger: with no transactions yet, the overview comes from the last snapshot', () => {
  const snapshot = { netWorth: 9000, month: { spent: 812, lastMonth: 900, categories: [{ name: 'Groceries', spent: 300 }] }, upcoming: [{ name: 'Rent', amount: 1500, due: '2026-12-20' }] };
  const o = L.overview(L.emptyLedger(), TODAY, { snapshot, history: { days: { '2026-12-01': { netWorth: 8800 }, '2026-12-16': { netWorth: 9000 } } } });
  assert.deepEqual([o.spent, o.lastMonthSameDay, o.netWorth], [812, 900, 9000]);
  assert.deepEqual(o.topCategories, [{ id: 'groceries', label: 'Groceries', spent: 300, budget: null }]);
  assert.equal(o.upcoming[0].name, 'Rent');
  assert.equal(o.netWorthTrend.length, 2);
  assert.deepEqual(o.pace, []);
});

test('ledger: the transaction list filters by month, words, category, account and review', () => {
  const l = household();
  let t = L.transactions(l, TODAY);
  assert.ok(t.list.every((x) => x.date.startsWith('2026-12')));
  assert.equal(t.months[0], '2026-12');
  assert.equal(t.list[0].accountName, CHECKING);
  assert.ok(t.list.find((x) => x.name === 'Streamly').recurring);
  t = L.transactions(l, TODAY, { q: 'pizza' });
  assert.equal(t.total, 2);
  t = L.transactions(l, TODAY, { month: '2026-11', category: 'groceries' });
  assert.deepEqual(t.list.map((x) => x.amount), [-70]);
  L.markReviewed(l, 'all');
  assert.equal(L.transactions(l, TODAY, { review: '1' }).total, 0);
  const acct = Object.values(l.accounts)[0];
  L.editAccount(l, { id: acct.id, hidden: true });
  assert.equal(L.transactions(l, TODAY, { q: 'pizza' }).total, 0, 'a hidden account\'s rows are left out');
  assert.equal(L.transactions(l, TODAY, { account: acct.id, q: 'pizza' }).total, 2, 'unless it is the account asked for');
});

test('ledger: each source\'s last sync is kept, however many other syncs came after it', () => {
  const l = L.emptyLedger();
  feed(l, 'claude', { accounts: [{ name: CHECKING, kind: 'cash', balance: 1 }] }, '2026-11-01T12:00:00.000Z');
  for (let i = 0; i < 60; i++) feed(l, 'copilot', { accounts: [{ name: CHECKING, kind: 'cash', balance: 1 }] }, `2026-12-${String(1 + (i % 16)).padStart(2, '0')}T12:00:00.000Z`);
  assert.equal(l.syncs.length, 50);
  assert.equal(L.lastSync(l, 'claude'), '2026-11-01T12:00:00.000Z');
  assert.equal(L.lastSync(l, 'file:ynab'), null);
});

test('ledger: a card paid past zero stays money owed back, in either sign a source writes debts', () => {
  const cards = (sign) => [
    { name: 'Rewards Card', institution: 'First Harbor', mask: '4321', kind: 'credit', balance: sign * 640 },
    { name: 'Travel Card', institution: 'First Harbor', mask: '5555', kind: 'credit', balance: sign * 90 },
    { name: 'Store Card', institution: 'First Harbor', mask: '7777', kind: 'credit', balance: sign * -250 },
    { name: 'Home Loan', institution: 'Maple Lending', mask: '8888', kind: 'loan', balance: sign * 1000 },
  ];
  for (const sign of [1, -1]) {
    const l = L.emptyLedger();
    feed(l, sign > 0 ? 'claude' : 'copilot', { accounts: cards(sign) });
    const by = Object.fromEntries(L.accounts(l, TODAY).map((a) => [a.name, a.balance]));
    assert.deepEqual(by, { 'Rewards Card': -640, 'Travel Card': -90, 'Store Card': 250, 'Home Loan': -1000 }, `debts written as ${sign > 0 ? 'positive' : 'negative'}`);
    assert.equal(L.netWorthOf(l), -1480);
  }
  const lone = L.emptyLedger();
  feed(lone, 'claude', { accounts: [{ name: 'Rewards Card', kind: 'credit', balance: 58.7 }] });
  feed(lone, 'copilot', { accounts: [{ name: 'Store Card', kind: 'credit', balance: -12 }, { name: 'Gift Card', kind: 'credit', balance: 12 }] });
  assert.deepEqual(L.accounts(lone, TODAY).map((a) => a.balance).sort(), [-12, -12, -58.7], 'one card, or a tie, counts as owed');
  assert.deepEqual([L.owedSign([]), L.owedSign([0, 5]), L.owedSign([-5, -1, 3]), L.owedSign([5, 1, -3])], [0, 1, -1, 1]);
});

test('ledger: accounts a source sends under one name stay apart, by their digits or their order', () => {
  const l = L.emptyLedger();
  const batch = (bump) => ({ accounts: [
    ...['3001', '8004', '5003', '4002'].map((mask, i) => ({ name: 'Credit Card', institution: 'Chase', mask, kind: 'credit', balance: -(i + 1) * 10 - bump })),
    { name: 'Apple Cash', institution: 'Apple Wallet', mask: null, kind: 'cash', balance: 5 + bump },
    { name: 'Apple Cash', institution: 'Apple Wallet', mask: null, kind: 'cash', balance: 7 + bump },
    { name: 'Health Savings Account', institution: 'Fidelity', mask: '9101', kind: 'investment', balance: 100 },
    { name: 'Health Savings Account', institution: 'Fidelity Investments', mask: '9202', kind: 'investment', balance: 200 },
  ] });
  feed(l, 'copilot', batch(0));
  feed(l, 'copilot', batch(1), '2026-12-10T19:00:00.000Z');
  const xs = L.accounts(l, TODAY);
  assert.equal(xs.length, 8);
  assert.deepEqual(xs.filter((a) => a.name === 'Credit Card').map((a) => [a.mask, a.balance]).sort(),
    [['3001', -11], ['4002', -41], ['5003', -31], ['8004', -21]]);
  assert.deepEqual(xs.filter((a) => a.name === 'Apple Cash').map((a) => a.balance).sort(), [6, 8], 'each keeps its own balance, sync after sync');
  feed(l, 'copilot', { transactions: [{ date: '2026-12-08', name: 'Corner Deli', amount: -9, account: { name: 'Credit Card', institution: 'Chase', mask: '5003' } }] });
  assert.equal(l.accounts[l.transactions[0].account].mask, '5003');
});

test('ledger: the net worth trend never mixes in days counted another way, and one point is no trend', () => {
  const l = L.emptyLedger();
  feed(l, 'copilot', { asOf: '2026-12-09', accounts: [{ name: CHECKING, kind: 'cash', balance: 1000 }, { name: 'Home', kind: 'other', balance: 50000 }] });
  const history = { days: { '2026-12-07': { netWorth: 900 }, '2026-12-08': { netWorth: 950 }, '2026-12-09': { netWorth: 51000 } } };
  assert.deepEqual(L.overview(l, '2026-12-09', { history }).netWorthTrend, [], 'the days before the ledger left out; one day left');
  assert.deepEqual(L.overview(L.emptyLedger(), '2026-12-09', { history }).netWorthTrend.map((p) => p.value), [900, 950, 51000]);
  feed(l, 'copilot', { asOf: '2026-12-10', accounts: [{ name: CHECKING, kind: 'cash', balance: 1100 }] }, '2026-12-10T19:00:00.000Z');
  assert.deepEqual(L.overview(l, '2026-12-10', { history }).netWorthTrend.map((p) => p.value), [51000, 51100]);
});

test('ledger: category names from Copilot for phone bills and HOA dues land in utilities and housing', () => {
  assert.deepEqual(['Telecommunication Services', 'Wireless', 'HOA', 'Homeowners Association', 'Loans'].map((c) => L.categoryFromText(c)),
    ['utilities', 'utilities', 'housing', 'housing', null]);
});
