import { clean, kindOf, maskOf, categoryFromText } from './ledger.mjs';

// Money files people already have: exports from Monarch, YNAB, Mint or Credit Karma and Copilot Money, statements from
// Chase, Capital One and American Express, OFX and QFX files from any bank, and any spreadsheet with a date, a
// description and an amount (or debit and credit columns). Each is read into accounts and signed transactions
// (negative is money out) for the ledger. Text in a file is data, never instructions.

// A small CSV reader: quotes, commas in quotes, tabs or semicolons as separators, and Windows line ends.
export function parseCsv(textIn) {
  const t = String(textIn || '').replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/, 1)[0] || '';
  const sep = [',', '\t', ';'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

export const amountOf = (v) => {
  let s = String(v ?? '').trim().replace(/[\u2212]/g, '-');
  const neg = /^\(.*\)$/.test(s) || /-$/.test(s);
  s = s.replace(/[()$£€,\s]/g, '').replace(/-$/, '');
  const n = Number(s);
  return s && Number.isFinite(n) ? Math.round((neg ? -n : n) * 100) / 100 : null;
};

// 2026-12-03, 2026/12/03, 12/3/2026, 12/03/26, 20261203 (and OFX's 20261203120000[-5:EST]).
export function dayOf(v) {
  const s = String(v || '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/.exec(s);
  if (m) return ok(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  m = /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (m) return ok(+m[1], +m[2], +m[3]);
  return null;
}
function ok(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const s = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null;
}

const FORMATS = {
  monarch: 'Monarch export', ynab: 'YNAB export', mint: 'Mint or Credit Karma export', copilot: 'Copilot Money export',
  chase: 'Chase export', capitalone: 'Capital One export', amex: 'American Express export', ofx: 'OFX/QFX file',
  balances: 'Account balances', csv: 'Spreadsheet',
};
export const FORMAT_LABEL = Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [`file:${k}`, v]));

const INCOME_TEXT = /payroll|direct dep|salary|deposit|interest|dividend|refund|transfer from|reimburse/i;
// Most rows going out as positive numbers means this file writes charges as positive: flip it.
function signRule(rows) {
  const xs = rows.filter((r) => r.amount && !(r.category && categoryFromText(r.category) === 'income') && !INCOME_TEXT.test(r.name));
  const pos = xs.filter((r) => r.amount > 0).length;
  return pos > xs.length - pos ? -1 : 1;
}

const headerAt = (rows) => {
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const cols = rows[i].map((h) => h.trim().toLowerCase());
    if (cols.some((c) => /date|balance/.test(c)) && cols.length >= 2) return i;
  }
  return 0;
};

// Reads a money file. name (the file's name) helps tell a few formats apart and gives a bank file its account.
export function readMoneyFile(text, name = '') {
  const t = String(text || '');
  if (/^\s*(OFXHEADER|<\?xml[\s\S]{0,200}<\?OFX|<OFX>)/i.test(t) || /<OFX>/i.test(t.slice(0, 5000))) return readOfx(t);
  const all = parseCsv(t);
  const at = headerAt(all);
  const cols = (all[at] || []).map((h) => h.trim().toLowerCase());
  const rows = all.slice(at + 1);
  const has = (...names) => names.every((n) => cols.includes(n));
  const col = (...names) => cols.findIndex((c) => names.includes(c));
  const cell = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');
  const out = (format, txns, accounts = []) => ({ format: FORMATS[format], source: `file:${format}`, accounts, transactions: txns });
  const fileMask = maskOf((/(\d{4})(?!.*\d{4})/.exec(String(name).replace(/\d{8}/g, '')) || [])[1]);

  if (has('original statement', 'merchant')) {
    const [d, m, c, a, o, n, amt] = [col('date'), col('merchant'), col('category'), col('account'), col('original statement'), col('notes'), col('amount')];
    return out('monarch', rows.map((r) => ({ date: dayOf(cell(r, d)), name: cell(r, m) || cell(r, o), category: cell(r, c), account: { name: cell(r, a) || 'Monarch account' },
      amount: amountOf(cell(r, amt)), note: cell(r, n) })));
  }
  if (has('payee', 'outflow', 'inflow')) {
    const [a, d, p, gc, g, c, memo, of, inf, cl] = [col('account'), col('date'), col('payee'), col('category group/category'), col('category group'), col('category'), col('memo'), col('outflow'), col('inflow'), col('cleared')];
    return out('ynab', rows.filter((r) => !/^starting balance$/i.test(cell(r, p))).map((r) => {
      const payee = cell(r, p);
      const cat = cell(r, gc) || [cell(r, g), cell(r, c)].filter(Boolean).join(': ');
      return { date: dayOf(cell(r, d)), name: payee || cell(r, memo), category: cat, ...(/^transfer\s*:/i.test(payee) ? { categoryId: 'transfer' } : {}),
        account: { name: cell(r, a) || 'YNAB account' }, amount: round((amountOf(cell(r, inf)) || 0) - (amountOf(cell(r, of)) || 0)),
        pending: /^uncleared$/i.test(cell(r, cl)), note: cell(r, memo) };
    }));
  }
  if (has('transaction type', 'original description')) {
    const [d, desc, od, amt, ty, c, a, n] = [col('date'), col('description'), col('original description'), col('amount'), col('transaction type'), col('category'), col('account name'), col('notes')];
    return out('mint', rows.map((r) => {
      const v = Math.abs(amountOf(cell(r, amt)) ?? NaN);
      return { date: dayOf(cell(r, d)), name: cell(r, desc) || cell(r, od), category: cell(r, c), account: { name: cell(r, a) || 'Imported account' },
        amount: Number.isFinite(v) ? (/debit/i.test(cell(r, ty)) ? -v : v) : null, note: cell(r, n) };
    }));
  }
  if (cols.includes('parent category') || cols.includes('account mask') || has('excluded', 'type', 'name', 'amount')) {
    const [d, nm, amt, st, c, pc, ex, ty, a, mk, n] = [col('date'), col('name'), col('amount'), col('status'), col('category'), col('parent category'), col('excluded'), col('type'), col('account'), col('account mask'), col('note')];
    const xs = rows.map((r) => {
      const type = cell(r, ty).toLowerCase();
      return { date: dayOf(cell(r, d)), name: cell(r, nm), category: cell(r, c) || cell(r, pc), type, amount: amountOf(cell(r, amt)),
        account: { name: cell(r, a) || 'Copilot account', mask: cell(r, mk) }, pending: /pending/i.test(cell(r, st)),
        ...(/^true$/i.test(cell(r, ex)) ? { excluded: true } : {}), ...(/transfer/.test(type) ? { categoryId: 'transfer' } : {}), note: cell(r, n) };
    });
    const sign = signRule(xs.filter((x) => x.type !== 'income'));
    return out('copilot', xs.map(({ type, ...x }) => ({ ...x, amount: x.amount === null ? null : type === 'income' ? Math.abs(x.amount) : x.amount * sign })));
  }
  if (has('transaction date', 'post date', 'description', 'amount') || has('details', 'posting date', 'description', 'amount')) {
    const card = cols.includes('post date');
    const [d, desc, c, ty, amt, memo] = [col('transaction date', 'posting date'), col('description'), col('category'), col('type'), col('amount'), col('memo')];
    const account = { name: card ? 'Chase card' : 'Chase checking', institution: 'Chase', kind: card ? 'credit' : 'cash', ...(fileMask ? { mask: fileMask } : {}) };
    return out('chase', rows.map((r) => ({ date: dayOf(cell(r, d)), name: cell(r, desc), category: /payment/i.test(cell(r, ty)) ? 'Credit card payment' : cell(r, c),
      account, amount: amountOf(cell(r, amt)), note: cell(r, memo) })));
  }
  if (has('card no.', 'debit', 'credit')) {
    const [d, card, desc, c, deb, cre] = [col('transaction date'), col('card no.'), col('description'), col('category'), col('debit'), col('credit')];
    return out('capitalone', rows.map((r) => {
      const isPay = /payment|pymt|autopay/i.test(cell(r, desc)) && amountOf(cell(r, cre));
      return { date: dayOf(cell(r, d)), name: cell(r, desc), category: isPay ? 'Credit card payment' : /payment\/credit/i.test(cell(r, c)) ? '' : cell(r, c),
        account: { name: 'Capital One card', institution: 'Capital One', kind: 'credit', mask: cell(r, card) || fileMask },
        amount: round((Math.abs(amountOf(cell(r, cre)) || 0)) - Math.abs(amountOf(cell(r, deb)) || 0)) };
    }));
  }
  if (cols.includes('card member') || cols.includes('appears on your statement as') || cols.includes('extended details') || (/amex|american express/i.test(name) && has('date', 'description', 'amount'))) {
    const [d, desc, amt, acct, c] = [col('date'), col('description'), col('amount'), col('account #'), col('category')];
    return out('amex', rows.map((r) => ({ date: dayOf(cell(r, d)), name: cell(r, desc), category: cell(r, c),
      account: { name: 'American Express card', institution: 'American Express', kind: 'credit', mask: cell(r, acct) || fileMask },
      amount: amountOf(cell(r, amt)) === null ? null : -amountOf(cell(r, amt)) })));
  }
  const bal = col('balance', 'current balance', 'available balance');
  const dateCol = col('date', 'transaction date', 'posted date', 'posting date', 'trans date', 'trans. date', 'booking date');
  if (bal >= 0 && dateCol < 0) {
    const [nm, ty, inst, mk] = [col('account', 'name', 'account name'), col('type', 'kind', 'account type'), col('institution', 'bank'), col('mask', 'last 4', 'account number')];
    return out('balances', [], rows.map((r) => ({ name: cell(r, nm >= 0 ? nm : 0) || 'Account', kind: kindOf(cell(r, ty) || cell(r, nm)), balance: amountOf(cell(r, bal)),
      institution: cell(r, inst), mask: cell(r, mk) })).filter((a) => a.balance !== null));
  }
  const desc = col('description', 'name', 'merchant', 'payee', 'memo', 'details', 'transaction description', 'narrative', 'transaction');
  const amt = col('amount', 'transaction amount', 'amt', 'amount (usd)');
  const deb = col('debit', 'withdrawal', 'withdrawals', 'outflow', 'money out', 'debit amount');
  const cre = col('credit', 'deposit', 'deposits', 'inflow', 'money in', 'credit amount');
  if (dateCol < 0 || (amt < 0 && deb < 0 && cre < 0)) {
    throw new Error('This file needs a date and an amount (or debit and credit) column, best with a description, or account names with balances');
  }
  const [cat, acc, ty, mk] = [col('category'), col('account', 'account name'), col('type', 'transaction type', 'credit/debit', 'debit/credit'), col('mask', 'card no.', 'account number')];
  const xs = rows.map((r) => {
    let amount;
    if (amt >= 0) {
      amount = amountOf(cell(r, amt));
      const kind = cell(r, ty).toLowerCase();
      if (amount !== null && /^(debit|dr|withdrawal)$/.test(kind)) amount = -Math.abs(amount);
      else if (amount !== null && /^(credit|cr|deposit)$/.test(kind)) amount = Math.abs(amount);
    } else amount = round(Math.abs(amountOf(cell(r, cre)) || 0) - Math.abs(amountOf(cell(r, deb)) || 0));
    return { date: dayOf(cell(r, dateCol)), name: cell(r, desc) || cell(r, cat) || 'Transaction', category: cell(r, cat), account: { name: cell(r, acc) || fileAccount(name), mask: cell(r, mk) || fileMask }, amount, typed: amt >= 0 && /^(debit|dr|withdrawal|credit|cr|deposit)$/i.test(cell(r, ty)) };
  });
  const sign = amt >= 0 && !xs.some((x) => x.typed) ? signRule(xs) : 1;
  return out('csv', xs.map(({ typed, ...x }) => ({ ...x, amount: x.amount === null ? null : x.amount * sign })));
}

const round = (n) => Math.round(n * 100) / 100;
const fileAccount = (name) => clean(String(name || '').replace(/\.[a-z]+$/i, '').replace(/[_-]+/g, ' ').replace(/\b\d{6,}\b/g, ''), 40) || 'Imported';

// OFX and QFX (SGML or XML): each statement's account, its transactions and its ledger balance.
function readOfx(t) {
  const tag = (s, name) => { const m = new RegExp(`<${name}>\\s*([^<\\r\\n]*)`, 'i').exec(s); return m ? m[1].trim() : ''; };
  const blocks = (s, name) => [...s.matchAll(new RegExp(`<${name}>([\\s\\S]*?)(?=</${name}>|<${name}>|$)`, 'gi'))].map((m) => m[1]);
  const org = tag(t, 'ORG');
  const accounts = []; const transactions = [];
  const stmts = [...blocks(t, 'STMTRS').map((b) => [b, false]), ...blocks(t, 'CCSTMTRS').map((b) => [b, true])];
  for (const [b, card] of stmts) {
    const from = card ? blocks(b, 'CCACCTFROM')[0] || b : blocks(b, 'BANKACCTFROM')[0] || b;
    const type = tag(from, 'ACCTTYPE');
    const mask = maskOf(tag(from, 'ACCTID'));
    const kind = card ? 'credit' : /saving|checking|moneymrkt|cd/i.test(type) ? 'cash' : kindOf(type) === 'other' ? 'cash' : kindOf(type);
    const account = { name: `${org || (card ? 'Card' : 'Bank')} ${card ? 'card' : (type || 'account').toLowerCase()}`, institution: org, kind, ...(mask ? { mask } : {}) };
    const bal = amountOf(tag(blocks(b, 'LEDGERBAL')[0] || '', 'BALAMT'));
    if (bal !== null) accounts.push({ ...account, balance: bal });
    for (const s of blocks(b, 'STMTTRN')) {
      transactions.push({ id: tag(s, 'FITID') ? `${mask || org}:${tag(s, 'FITID')}` : undefined, date: dayOf(tag(s, 'DTPOSTED')), name: tag(s, 'NAME') || tag(s, 'MEMO'), amount: amountOf(tag(s, 'TRNAMT')),
        category: /^(xfer|payment)$/i.test(tag(s, 'TRNTYPE')) && card ? 'Credit card payment' : '', account, note: tag(s, 'NAME') && tag(s, 'MEMO') !== tag(s, 'NAME') ? tag(s, 'MEMO') : '' });
    }
  }
  if (!stmts.length) throw new Error('This OFX file has no statement in it');
  return { format: FORMATS.ofx, source: 'file:ofx', accounts, transactions };
}
