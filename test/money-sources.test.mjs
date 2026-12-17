import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-msrc-'));
const M = await import('../lib/money.mjs');

test('the prompt for Claude asks for Personal Finance and the one tool that saves the numbers', () => {
  const p = M.moneyPrompt();
  assert.match(p, /Personal Finance/);
  assert.match(p, /save_money_snapshot/);
  assert.match(p, /last 4 digits/);
  assert.doesNotMatch(p, /buy|sell|invest in/i);
});

test('a CSV of accounts gives balances and net worth', () => {
  const csv = 'Account,Type,Balance\n"Everyday Checking 1234567890",checking,"$2,500.10"\nTravel Card,credit card,-640.5\nBrokerage,investment,10000\n';
  const s = M.fromCsv(csv, { today: '2026-12-17' });
  assert.deepEqual(s.accounts.map((a) => [a.kind, a.balance]), [['cash', 2500.1], ['credit', -640.5], ['investment', 10000]]);
  assert.equal(s.netWorth, 11859.6);
  assert.equal(s.month, undefined);
});

test('a CSV of transactions gives this month to date, the same days last month and the top categories', () => {
  const csv = [
    'Date,Description,Category,Amount',
    '2026-12-02,Grocer,Groceries,-80.00',
    '12/05/2026,Fuel,Transport,-40',
    '2026-12-10,Card payment,Payment,-500',
    '2026-12-11,Salary,Income,3000',
    '2026-12-16,Grocer,Groceries,-20.5',
    '2026-11-03,Grocer,Groceries,-60',
    '2026-11-25,Late in the month,Shopping,-999',
  ].join('\n');
  const s = M.fromCsv(csv, { today: '2026-12-17' });
  assert.equal(s.month.label, 'December');
  assert.equal(s.month.spent, 140.5);
  assert.equal(s.month.lastMonth, 60);
  assert.deepEqual(s.month.categories, [{ name: 'Groceries', spent: 100.5 }, { name: 'Transport', spent: 40 }]);
  assert.equal(s.accounts, undefined);
});

test('an import keeps what the CSV does not have from the last snapshot, and a CSV with neither shape is refused', () => {
  M.saveMoney({ asOf: '2026-12-16', netWorth: 5, accounts: [{ name: 'Old', kind: 'cash', balance: 5 }], month: {}, upcoming: [{ name: 'Rent', amount: 900, due: '2026-12-20' }], credits: [] }, 'claude');
  const s = M.importCsv('Date,Amount\n2026-12-03,-12\n', { today: '2026-12-17' });
  assert.equal(s.source, 'csv');
  assert.equal(s.month.spent, 12);
  assert.equal(s.accounts[0].name, 'Old');
  assert.equal(s.upcoming[0].name, 'Rent');
  assert.throws(() => M.importCsv('a,b\n1,2\n', { today: '2026-12-17' }), /Balance|Date and Amount/);
});
