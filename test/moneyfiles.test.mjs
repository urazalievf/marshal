import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-files-'));
const F = await import('../lib/moneyfiles.mjs');

const amounts = (f) => f.transactions.map((t) => t.amount);

test('files: dates, amounts and separators in the shapes banks write them', () => {
  for (const [s, want] of [['2026-12-03', '2026-12-03'], ['2026/12/3', '2026-12-03'], ['12/3/2026', '2026-12-03'], ['12/03/26', '2026-12-03'],
    ['20261203', '2026-12-03'], ['20261203120000[-5:EST]', '2026-12-03'], ['13/45/2026', null], ['2026-02-30', null], ['soon', null]])
    assert.equal(F.dayOf(s), want, s);
  for (const [s, want] of [['$1,234.50', 1234.5], ['(12.00)', -12], ['12.00-', -12], ['\u22125', -5], ['-3', -3], ['', null], ['n/a', null]])
    assert.equal(F.amountOf(s), want, s);
  assert.deepEqual(F.parseCsv('\uFEFFa;b\r\n"x;1";2\r\n'), [['a', 'b'], ['x;1', '2']]);
  assert.deepEqual(F.parseCsv('a\tb\n"q ""w"""\t2\n'), [['a', 'b'], ['q "w"', '2']]);
});

test('files: Monarch', () => {
  const f = F.readMoneyFile([
    'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags',
    '2026-12-03,Maple Grocer,Groceries,Joint Checking (...1234),MAPLE GROCER #12,,-54.20,',
    '2026-12-05,Acme Payroll,Paychecks,Joint Checking (...1234),ACME PAYROLL,,2500.00,',
  ].join('\n'), 'transactions.csv');
  assert.deepEqual([f.format, f.source], ['Monarch export', 'file:monarch']);
  assert.deepEqual(amounts(f), [-54.2, 2500]);
  assert.equal(f.transactions[0].category, 'Groceries');
});

test('files: YNAB, without the starting balance, with transfers and uncleared rows', () => {
  const f = F.readMoneyFile([
    '"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"',
    '"Joint Checking","","12/01/2026","Starting Balance","Inflow: Ready to Assign","Inflow","Ready to Assign","","$0.00","$1,000.00","Reconciled"',
    '"Joint Checking","","12/03/2026","Maple Grocer","Everyday: Groceries","Everyday","Groceries","","$54.20","$0.00","Cleared"',
    '"Joint Checking","","12/04/2026","Transfer : Rewards Card","","","","","$300.00","$0.00","Cleared"',
    '"Joint Checking","","12/06/2026","Blue Heron Cafe","Everyday: Coffee","Everyday","Coffee","","$4.50","$0.00","Uncleared"',
  ].join('\n'), 'Budget as of 2026-12-17.csv');
  assert.equal(f.source, 'file:ynab');
  assert.deepEqual(amounts(f), [-54.2, -300, -4.5]);
  assert.equal(f.transactions[1].categoryId, 'transfer');
  assert.deepEqual(f.transactions.map((t) => t.pending), [false, false, true]);
});

test('files: Mint and Credit Karma', () => {
  const f = F.readMoneyFile([
    '"Date","Description","Original Description","Amount","Transaction Type","Category","Account Name","Labels","Notes"',
    '"12/03/2026","Maple Grocer","MAPLE GROCER 12","54.20","debit","Groceries","Joint Checking","",""',
    '"12/05/2026","Acme Payroll","ACME PAYROLL","2500.00","credit","Paycheck","Joint Checking","",""',
  ].join('\n'));
  assert.equal(f.source, 'file:mint');
  assert.deepEqual(amounts(f), [-54.2, 2500]);
  assert.equal(f.transactions[0].account.name, 'Joint Checking');
});

test('files: a Copilot Money export, with its excluded and transfer rows', () => {
  const f = F.readMoneyFile([
    'date,name,amount,status,category,parent category,excluded,tags,type,account,account mask,note,recurring',
    '2026-12-03,Maple Grocer,54.20,posted,Groceries,Food,false,,regular,Rewards Card,4321,,',
    '2026-12-05,Acme Payroll,-2500.00,posted,Paychecks,Income,false,,income,Everyday Checking,1234,,',
    '2026-12-06,Card payment,300.00,posted,,,true,,internal transfer,Everyday Checking,1234,,',
    '2026-12-07,Blue Heron Cafe,4.50,pending,Coffee,Food,false,,regular,Rewards Card,4321,,',
  ].join('\n'));
  assert.equal(f.source, 'file:copilot');
  assert.deepEqual(amounts(f), [-54.2, 2500, -300, -4.5]);
  assert.equal(f.transactions[2].categoryId, 'transfer');
  assert.equal(f.transactions[2].excluded, true);
  assert.equal(f.transactions[0].excluded, undefined);
  assert.equal(f.transactions[3].pending, true);
  assert.equal(f.transactions[0].account.mask, '4321');
});

test('files: Chase card and checking, with the card\'s last four digits from the file name', () => {
  const card = F.readMoneyFile([
    'Transaction Date,Post Date,Description,Category,Type,Amount,Memo',
    '12/03/2026,12/04/2026,MAPLE GROCER,Groceries,Sale,-54.20,',
    '12/05/2026,12/05/2026,Payment Thank You-Mobile,,Payment,500.00,',
  ].join('\n'), 'Chase4321_Activity20261217.CSV');
  assert.equal(card.source, 'file:chase');
  assert.deepEqual(amounts(card), [-54.2, 500]);
  assert.deepEqual([card.transactions[0].account.kind, card.transactions[0].account.mask], ['credit', '4321']);
  assert.equal(card.transactions[1].category, 'Credit card payment');
  const checking = F.readMoneyFile([
    'Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #',
    'DEBIT,12/03/2026,LAKESIDE POWER AUTOPAY,-80.00,ACH_DEBIT,1120.00,,',
    'CREDIT,12/05/2026,ACME PAYROLL PPD ID: 99,2500.00,ACH_CREDIT,3620.00,,',
  ].join('\n'), 'Chase1234_Activity_20261217.CSV');
  assert.deepEqual(amounts(checking), [-80, 2500]);
  assert.equal(checking.transactions[0].account.kind, 'cash');
});

test('files: Capital One, debits and credits in their own columns', () => {
  const f = F.readMoneyFile([
    'Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit',
    '2026-12-03,2026-12-04,5678,MAPLE GROCER,Merchandise,54.20,',
    '2026-12-05,2026-12-05,5678,CAPITAL ONE MOBILE PYMT,Payment/Credit,,300.00',
  ].join('\n'));
  assert.equal(f.source, 'file:capitalone');
  assert.deepEqual(amounts(f), [-54.2, 300]);
  assert.equal(f.transactions[1].category, 'Credit card payment');
  assert.equal(f.transactions[0].account.mask, '5678');
});

test('files: American Express, where charges are positive', () => {
  const f = F.readMoneyFile([
    'Date,Description,Card Member,Account #,Amount',
    '12/03/2026,MAPLE GROCER,ALEX RIVERA,-91005,54.20',
    '12/05/2026,AUTOPAY PAYMENT - THANK YOU,ALEX RIVERA,-91005,-500.00',
  ].join('\n'), 'activity.csv');
  assert.equal(f.source, 'file:amex');
  assert.deepEqual(amounts(f), [-54.2, 500]);
  assert.equal(f.transactions[0].account.kind, 'credit');
});

const OFX = `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261217120000<LANGUAGE>ENG<FI><ORG>First Harbor<FID>1234</FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>011000015<ACCTID>000123456789<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261201<DTEND>20261217
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203120000[-5:EST]<TRNAMT>-54.20<FITID>2026120301<NAME>MAPLE GROCER<MEMO>STORE 12</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261205<TRNAMT>2500.00<FITID>2026120502<NAME>ACME PAYROLL</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>3620.00<DTASOF>20261217</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD<CCACCTFROM><ACCTID>4111000022224321</CCACCTFROM>
<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206<TRNAMT>-4.50<FITID>A1<NAME>BLUE HERON CAFE</STMTTRN></BANKTRANLIST>
<LEDGERBAL><BALAMT>-640.50<DTASOF>20261217</LEDGERBAL></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>
</OFX>`;

test('files: OFX and QFX, each statement\'s account with its last four digits only', () => {
  const f = F.readMoneyFile(OFX, 'export.qfx');
  assert.equal(f.source, 'file:ofx');
  assert.deepEqual(f.accounts.map((a) => [a.kind, a.mask, a.balance]), [['cash', '6789', 3620], ['credit', '4321', -640.5]]);
  assert.deepEqual(amounts(f), [-54.2, 2500, -4.5]);
  assert.deepEqual(f.transactions.map((t) => t.date), ['2026-12-03', '2026-12-05', '2026-12-06']);
  assert.equal(f.transactions[0].id, '6789:2026120301');
  assert.doesNotMatch(JSON.stringify(f), /123456789|41110000|011000015/);
  assert.throws(() => F.readMoneyFile('<OFX></OFX>'), /no statement/);
});

test('files: any other spreadsheet: a date, a description and an amount, or debits and credits', () => {
  const plain = F.readMoneyFile('Date,Description,Amount\n2026-12-03,Maple Grocer,54.20\n2026-12-04,Blue Heron Cafe,4.50\n2026-12-05,Acme Payroll deposit,-2500\n', 'my bank.csv');
  assert.deepEqual([plain.source, plain.format], ['file:csv', 'Spreadsheet']);
  assert.deepEqual(amounts(plain), [-54.2, -4.5, 2500], 'charges written as positive are flipped');
  assert.equal(plain.transactions[0].account.name, 'my bank');
  const signed = F.readMoneyFile('Date,Description,Amount\n12/03/26,Maple Grocer,-54.20\n12/05/26,Acme Payroll,2500\n');
  assert.deepEqual(amounts(signed), [-54.2, 2500]);
  const split = F.readMoneyFile('Account Name : Everyday Checking\nAccount Number : XXXX1234\n\nTrans. Date,Narrative,Withdrawals,Deposits\n20261203,Maple Grocer,54.20,\n20261205,Acme Payroll,,2500\n');
  assert.deepEqual(amounts(split), [-54.2, 2500]);
  assert.equal(split.transactions[0].date, '2026-12-03');
  const typed = F.readMoneyFile('Date,Memo,Amount,Type\n2026-12-03,Maple Grocer,54.20,Debit\n2026-12-05,Acme Payroll,2500,Credit\n');
  assert.deepEqual(amounts(typed), [-54.2, 2500]);
  const balances = F.readMoneyFile('Account,Type,Balance\n"Everyday Checking 1234567890",checking,"$2,500.10"\nTravel Card,credit card,-640.5\n');
  assert.equal(balances.source, 'file:balances');
  assert.deepEqual(balances.accounts.map((a) => [a.kind, a.balance]), [['cash', 2500.1], ['credit', -640.5]]);
  assert.equal(F.readMoneyFile('Date,Amount\n2026-12-03,-12\n').transactions[0].name, 'Transaction', 'a description is best, not a must');
  assert.throws(() => F.readMoneyFile('a,b\n1,2\n'), /a date and an amount/);
});
