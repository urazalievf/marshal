import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-mserv-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-mservv-'));
const S = await import('../lib/settings.mjs');
const { makeDeps, createServer } = await import('../lib/server.mjs');

const YNAB = [
  '"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"',
  '"Joint Checking","","12/03/2026","Maple Grocer","Everyday: Groceries","Everyday","Groceries","","$54.20","$0.00","Cleared"',
  '"Joint Checking","","12/06/2026","Blue Heron Cafe","Everyday: Coffee","Everyday","Coffee","","$4.50","$0.00","Cleared"',
].join('\n');

test('money endpoints: import, list, recategorize, review, budget, hide and merge, on the real ledger', async () => {
  S.set('money.sources', ['claude']);
  const d = makeDeps({ helper: async () => ({}) });
  const r = d.moneyImport({ text: YNAB, name: 'My Budget as of 2026-12-17.csv' });
  assert.deepEqual([r.ok, r.format, r.added, r.updated, r.merged, r.accounts], [true, 'YNAB export', 2, 0, 0, 1]);
  assert.equal(d.moneyImport({ csv: YNAB }).updated, 2, 'the older {csv} body still works');
  assert.throws(() => d.moneyImport({ text: '' }), /under 5 MB/);

  const t = d.moneyTransactions({ month: '2026-12' });
  assert.equal(t.total, 2);
  const cafe = t.list.find((x) => x.name === 'Blue Heron Cafe');
  assert.deepEqual([cafe.category, cafe.accountName, cafe.sources, cafe.reviewed], ['coffee', 'Joint Checking', ['file:ynab'], false]);
  assert.deepEqual(d.moneyTxn({ id: cafe.id, category: 'restaurants', always: true, note: 'With a friend' }), { ok: true, changed: 1 });
  assert.equal(d.moneyTransactions({ q: 'friend' }).list[0].category, 'restaurants');
  assert.throws(() => d.moneyTxn({ id: cafe.id, category: 'yachts' }), /No such category/);
  assert.deepEqual(d.moneyReview({ ids: 'all' }), { ok: true, changed: 2 });
  assert.equal(d.moneyTransactions({ review: '1' }).total, 0);
  assert.deepEqual(d.moneyBudget({ category: 'groceries', amount: 400 }), { ok: true });
  assert.throws(() => d.moneyBudget({ category: 'groceries', amount: '400' }), /number/);
  assert.throws(() => d.moneyBudget({ category: 'groceries', amount: 2_000_000 }), /between/);
  assert.deepEqual(d.moneyRecurring({ id: 'r123', hidden: true }), { ok: true });

  const m = d.money();
  for (const k of ['on', 'source', 'sources', 'syncedAt', 'stale', 'empty', 'prompt', 'categories', 'overview', 'budgets', 'recurring', 'cashflow', 'accounts', 'holdings', 'snapshot', 'report', 'running'])
    assert.ok(k in m, k);
  assert.equal(m.budgets.find((b) => b.id === 'groceries').budget, 400);
  assert.equal(m.sources.find((s) => s.id === 'file:ynab').label, 'YNAB export');
  const [acct] = m.accounts;
  assert.deepEqual(d.moneyAccount({ id: acct.id, name: 'Household', hidden: true }), { ok: true });
  assert.deepEqual([d.money().accounts[0].name, d.money().accounts[0].hidden], ['Household', true]);
  assert.throws(() => d.moneyAccount({ id: 'nope', hidden: true }), /No such account/);
  assert.throws(() => d.moneyRefresh(), /Copilot Money is not one of the sources/);
});

test('money endpoints: a money file may be a few megabytes, other bodies stay small', async (t) => {
  const srv = createServer(makeDeps({ helper: async () => ({}) }));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'x-marshal': '1', 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const rows = Array.from({ length: 3000 }, (_, i) => `2026-11-${String(1 + (i % 28)).padStart(2, '0')},Pinecrest Market order ${i},-${(i % 90) + 1}.25`);
  const big = ['Date,Description,Amount', ...rows].join('\n');
  assert.ok(big.length > 64 * 1024);
  const r = await post('/api/money/import', { text: big, name: 'statement.csv' });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await r.json()).added, 3000);
  assert.equal((await post('/api/life/item', { id: big })).status, 413);
  const list = await (await fetch(`${base}/api/money/transactions?month=2026-11&q=order%2012`)).json();
  assert.ok(list.total > 0 && list.list.every((x) => x.raw.includes('order 12')));
});

test('life: the owner sees open reminders from the Reminders app, and ticks them done through the helper', async () => {
  const calls = [];
  const open = [{ id: 'r1', title: 'Renew passport', list: 'Personal', due: null, timed: false, priority: 1 }];
  const helper = async (cmd, input) => { calls.push([cmd, input]); return cmd === 'reminders' ? open : cmd === 'complete-reminder' ? { ...open[0], id: input.id } : []; };
  S.set('privacy.reminders', false);
  const d = makeDeps({ helper });
  const off = await d.life();
  assert.deepEqual([off.remindersOn, off.reminders], [false, []]);
  await assert.rejects(d.reminder({ id: 'r1' }), /Reminders is off/);
  S.set('privacy.reminders', true);
  const on = await d.life();
  assert.deepEqual([on.remindersOn, on.reminders.map((r) => r.title)], [true, ['Renew passport']]);
  assert.deepEqual(await d.reminder({ id: 'r1' }), { ok: true, reminder: { ...open[0] } });
  await d.reminder({ id: 'r1', completed: false });
  assert.deepEqual(calls.filter(([c]) => c === 'complete-reminder').map(([, i]) => i), [{ id: 'r1', completed: true }, { id: 'r1', completed: false }]);
  await assert.rejects(d.reminder({}), /Which reminder/);
  S.set('privacy.reminders', false);
});
