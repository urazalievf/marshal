import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { paths } from './paths.mjs';
import { readJson, updateJson } from './store.mjs';

// The money ledger: every account and transaction Marshal has seen, kept on this Mac. Several sources can feed it at
// once (Copilot Money, Personal Finance in the Claude app, files from Monarch, YNAB, Mint, a bank or a spreadsheet).
// Each source's account is linked to one ledger account, and a purchase that two sources both report is kept once.
// Numbers only, facts only: nothing here says what to buy or sell. Merchant and account text is data.

export const ledgerFile = () => join(paths().home, 'money-ledger.json');
export const emptyLedger = () => ({ v: 1, accounts: {}, links: [], balances: {}, transactions: [], holdings: [], rules: [], budgets: {}, hiddenRecurring: [], syncs: [], synced: {}, covered: {} });
const shape = (x) => {
  const e = emptyLedger();
  if (!x || typeof x !== 'object') return e;
  for (const k of Object.keys(e)) if (x[k] !== undefined && typeof x[k] === typeof e[k] && Array.isArray(x[k]) === Array.isArray(e[k])) e[k] = x[k];
  return e;
};
export const loadLedger = () => shape(readJson(ledgerFile(), null));
// Read, change and write under the lock; fn changes the ledger in place and returns what the caller wants back.
export function updateLedger(fn) {
  let out;
  updateJson(ledgerFile(), null, (x) => { const l = shape(x); out = fn(l); return l; });
  return out;
}

// ---------- small helpers ----------

export const KINDS = ['cash', 'credit', 'investment', 'loan', 'other'];
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? r2(v) : null);
const hash = (s, n = 12) => createHash('sha1').update(String(s)).digest('hex').slice(0, n);
// Banks put account numbers in names now and then: only the last four digits are kept.
export const clean = (s, n = 60) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\d[\d -]{4,}(\d{4})\b/g, '••$1').replace(/\s+/g, ' ').trim().slice(0, n);
export const maskOf = (m) => { const d = String(m ?? '').replace(/\D/g, ''); return d.length >= 2 ? d.slice(-4) : null; };
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

const D = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
export const addDays = (s, n) => new Date(D(s) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((D(b) - D(a)) / 86_400_000);
export const monthDays = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
export const prevMonth = (ym) => { let y = +ym.slice(0, 4); let m = +ym.slice(5, 7) - 1; if (!m) { y--; m = 12; } return `${y}-${String(m).padStart(2, '0')}`; };
export function addMonths(s, n) {
  const y = +s.slice(0, 4); const m = +s.slice(5, 7) - 1 + n; const yy = y + Math.floor(m / 12); const mm = ((m % 12) + 12) % 12;
  const ym = `${yy}-${String(mm + 1).padStart(2, '0')}`;
  return `${ym}-${String(Math.min(+s.slice(8, 10), monthDays(ym))).padStart(2, '0')}`;
}
export const monthLabel = (ym, month = 'long') => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 15)).toLocaleString('en-US', { month, timeZone: 'UTC' });

export function kindOf(s) {
  const t = String(s || '').toLowerCase();
  if (/credit/.test(t)) return 'credit';
  if (/loan|mortgage|student|auto loan|line of credit/.test(t)) return 'loan';
  if (/invest|brokerage|retire|401|ira\b|roth|hsa|stock|crypto/.test(t)) return 'investment';
  if (/check|saving|cash|money market|deposit|bank|cd\b/.test(t)) return 'cash';
  return 'other';
}

// ---------- categories ----------

export const CATEGORIES = [
  ['groceries', 'Groceries'], ['restaurants', 'Restaurants'], ['coffee', 'Coffee'], ['shopping', 'Shopping'], ['travel', 'Travel'],
  ['transport', 'Transport'], ['car', 'Car'], ['housing', 'Housing'], ['utilities', 'Utilities'], ['subscriptions', 'Subscriptions'],
  ['entertainment', 'Entertainment'], ['health', 'Health'], ['personal', 'Personal care'], ['education', 'Education'],
  ['gifts', 'Gifts & donations'], ['fees', 'Fees & interest'], ['taxes', 'Taxes'], ['other', 'Other'],
].map(([id, label]) => ({ id, label, group: 'spend' })).concat([{ id: 'income', label: 'Income', group: 'income' }, { id: 'transfer', label: 'Transfers', group: 'transfer' }]);
const CAT = new Map(CATEGORIES.map((c) => [c.id, c]));
export const groupOf = (id) => CAT.get(id)?.group || 'spend';
export const isCategory = (id) => CAT.has(id);

// Plaid's personal finance categories, detailed first (longest prefix wins).
const PLAID = [
  ['FOOD_AND_DRINK_GROCERIES', 'groceries'], ['FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR', 'groceries'], ['FOOD_AND_DRINK_COFFEE', 'coffee'], ['FOOD_AND_DRINK', 'restaurants'],
  ['TRANSPORTATION', 'transport'], ['TRAVEL', 'travel'],
  ['RENT_AND_UTILITIES_RENT', 'housing'], ['RENT_AND_UTILITIES', 'utilities'],
  ['LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', 'transfer'], ['LOAN_PAYMENTS_MORTGAGE_PAYMENT', 'housing'], ['LOAN_PAYMENTS_CAR_PAYMENT', 'car'], ['LOAN_PAYMENTS', 'other'],
  ['TRANSFER_IN', 'transfer'], ['TRANSFER_OUT', 'transfer'], ['INCOME', 'income'], ['BANK_FEES', 'fees'],
  ['ENTERTAINMENT', 'entertainment'], ['GENERAL_MERCHANDISE', 'shopping'],
  ['GENERAL_SERVICES_EDUCATION', 'education'], ['GENERAL_SERVICES_AUTOMOTIVE', 'car'], ['GENERAL_SERVICES', 'other'],
  ['MEDICAL', 'health'], ['PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS', 'health'], ['PERSONAL_CARE', 'personal'],
  ['GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT', 'taxes'], ['GOVERNMENT_AND_NON_PROFIT_DONATIONS', 'gifts'], ['GOVERNMENT_AND_NON_PROFIT', 'other'],
  ['HOME_IMPROVEMENT', 'housing'],
].sort((a, b) => b[0].length - a[0].length);

// Category names other apps use (Copilot, Monarch, YNAB, Mint, banks), by the words in them. Order matters.
const WORDS = [
  [/^(transfers?|internal transfers?|credit card payments?|payments?|balance adjustments?)$|\btransfer\b|card payment/, 'transfer'],
  [/income|salary|paycheck|payroll|wages|dividend|interest (income|earned)|ready to assign|reimburse/, 'income'],
  [/grocer|supermarket/, 'groceries'],
  [/coffee|cafe/, 'coffee'],
  [/restaurant|dining|food|takeout|fast food|\bbars?\b|drinks|alcohol/, 'restaurants'],
  [/subscription|software|streaming|membership/, 'subscriptions'],
  [/travel|vacation|hotel|lodging|airline|flight/, 'travel'],
  [/\bgas\b|fuel|parking|ride ?share|taxi|transit|toll|transport|commut/, 'transport'],
  [/\bcar\b|auto|vehicle/, 'car'],
  [/rent|mortgage|housing|home improvement|\bhome\b|furnish|\bhoa\b|homeowner/, 'housing'],
  [/utilit|electric|internet|phone|cable|water|insurance|telecom|wireless/, 'utilities'],
  [/entertainment|movie|music|game|recreation|hobb|fun\b/, 'entertainment'],
  [/health|medical|pharmacy|doctor|dentist|dental|fitness|gym|wellness/, 'health'],
  [/personal|beauty|hair|spa|clothing care/, 'personal'],
  [/education|tuition|school|books?\b|course/, 'education'],
  [/gift|donation|charit/, 'gifts'],
  [/\bfees?\b|interest|bank charge|finance charge/, 'fees'],
  [/\btax/, 'taxes'],
  [/shopping|merchandise|clothing|electronics|household|general/, 'shopping'],
  [/other|uncategori|miscellaneous|misc\b/, 'other'],
];

// A few merchants by name, for rows that come with no category at all.
const MERCHANTS = [
  [/whole foods|trader joe|safeway|kroger|aldi|publix|wegmans|h-e-b|heb\b|sprouts|grocery|market\b/, 'groceries'],
  [/starbucks|dunkin|peet'?s|blue bottle|coffee|cafe/, 'coffee'],
  [/doordash|uber ?eats|grubhub|mcdonald|chipotle|sweetgreen|pizza|burger|taco|sushi|restaurant|grill|kitchen/, 'restaurants'],
  [/netflix|spotify|hulu|disney ?\+|youtube|apple\.com\/bill|icloud|adobe|dropbox|patreon|substack|github|openai/, 'subscriptions'],
  [/\buber\b|lyft|shell\b|chevron|exxon|mobil|\bbp\b|parking|transit|metro|toll/, 'transport'],
  [/airbnb|delta|united air|american air|southwest|marriott|hilton|hyatt|expedia|booking\.com/, 'travel'],
  [/amazon|target|walmart|costco|best buy|ikea|etsy|ebay/, 'shopping'],
  [/cvs|walgreens|pharmacy|clinic|dental|hospital/, 'health'],
  [/comcast|xfinity|verizon|at&t|t-mobile|electric|\bpower\b|energy|water dept|gas co|utility/, 'utilities'],
  [/payroll|direct dep|salary/, 'income'],
  [/payment thank you|autopay payment|credit card payment|online transfer|transfer (to|from)/, 'transfer'],
];

export function categoryFromText(t) {
  const s = String(t || '').trim();
  if (!s) return null;
  if (/^[A-Z_]+$/.test(s) && s.includes('_')) return PLAID.find(([p]) => s.startsWith(p))?.[1] || null;
  const low = s.toLowerCase();
  if (CAT.has(low)) return low;
  return WORDS.find(([re]) => re.test(low))?.[1] || null;
}

// Rules the person made beat the source's category; then the source's category; then the merchant's name.
export function categorize({ name, srcCategory, amount, kind }, rules = []) {
  const n = String(name || '').toLowerCase();
  const rule = rules.find((r) => r.merchant === n);
  if (rule && CAT.has(rule.category)) return rule.category;
  const fromSrc = categoryFromText(srcCategory);
  if (fromSrc) return fromSrc;
  const byName = MERCHANTS.find(([re]) => re.test(n))?.[1];
  if (byName) return byName;
  // Money in with nothing to go by: income into a bank account, a refund on a card.
  return amount > 0 && kind !== 'credit' ? 'income' : 'other';
}

// "SQ *BLUE BOTTLE #1234 OAKLAND" -> "Blue Bottle Oakland".
export function cleanName(raw) {
  let s = clean(raw, 120)
    .replace(/^(pos|debit|purchase|checkcard|check card|ach|recurring|preauthorized|visa|card)\s+(purchase\s+|debit\s+)?/i, '')
    .replace(/^(sq|tst|sp|pp|paypal|dd|py|in|ck)\s*\*\s*/i, '')
    .replace(/#\s*\d+/g, ' ').replace(/••\d{4}/g, ' ').replace(/\b\d{4,}\b/g, ' ').replace(/\s+\d{1,3}$/g, '')
    .replace(/\s+/g, ' ').trim();
  if (!s) s = clean(raw, 60);
  if (s === s.toUpperCase() && /[A-Z]/.test(s)) s = s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return s.slice(0, 60);
}

const STOP = new Set(['the', 'and', 'inc', 'llc', 'com', 'www', 'payment', 'purchase', 'pos', 'debit', 'card', 'online', 'store', 'co']);
const tokens = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
export function similarNames(a, b) {
  const na = norm(a); const nb = norm(b);
  if (!na || !nb) return false;
  if ((na.length >= 3 && nb.includes(na)) || (nb.length >= 3 && na.includes(nb))) return true;
  const tb = new Set(tokens(b));
  return tokens(a).some((w) => tb.has(w));
}

// ---------- sources and accounts ----------

export const sourceOf = (txnId) => String(txnId).split('#')[0];
export const sourcesOf = (t) => [...new Set((t.ids || [t.id]).map(sourceOf))];
const sameKind = (a, b) => a === b || a === 'other' || b === 'other' || !a || !b;
const instOf = (s) => norm(s).replace(/(bank|na|financial|card|services)$/g, '');

// The account a source's account belongs to: its link, else an account that is plainly the same one (same institution and
// last four digits; or, with no digits, same institution, kind and name), else a new account. used holds the links a batch of
// accounts has taken, so two accounts a source sends alike (four cards all named "Credit Card") stay four.
const instFits = (a, b) => { const x = instOf(a); const y = instOf(b); return !x || !y || x === y; };
function linkAccount(l, source, a, now, used = null) {
  const mask = maskOf(a.mask);
  const name = clean(a.name || a.id || 'Account');
  const named = Boolean(clean(a.name));
  const inst = clean(a.institution || '', 40);
  const kind = KINDS.includes(a.kind) ? a.kind : kindOf(a.kind || a.name);
  const key = a.id ? `id:${clean(a.id, 80)}` : `${instOf(inst)}|${mask || ''}|${norm(name)}`;
  const free = (x) => x.source === source && l.accounts[x.account] && !used?.has(x);
  // Two accounts that both show their last four digits are the same only when the digits are; without them, the name decides.
  const fits = (x) => (mask && x.mask ? x.mask === mask : norm(x.name) === norm(name)) && instFits(l.accounts[x.account].institution, inst);
  let link = l.links.find((x) => free(x) && x.key === key) || l.links.find((x) => free(x) && fits(x));
  if (!link) {
    const same = Object.values(l.accounts).find((acc) => {
      // An account this source already has under another key is a different account of that source.
      if (!sameKind(acc.kind, kind) || l.links.some((k) => k.account === acc.id && k.source === source)) return false;
      const ai = instOf(acc.institution); const bi = instOf(inst);
      const instOk = !ai || !bi || ai === bi;
      if (mask && acc.mask) return mask === acc.mask && instOk;
      return instOk && (ai || bi ? ai === bi : true) && norm(acc.name) === norm(name) && norm(name).length > 2;
    });
    let id = same?.id || `a${hash(`${source}|${key}`, 10)}`;
    if (!same) for (let n = 2; l.accounts[id]; n++) id = `a${hash(`${source}|${key}|${n}`, 10)}`;
    if (!same) l.accounts[id] = { id, name, kind, ...(inst ? { institution: inst } : {}), ...(mask ? { mask } : {}), balance: null, limit: null, updatedAt: now, sources: [], hidden: false, user: {}, bySource: {} };
    link = { source, key, account: id, name, ...(mask ? { mask } : {}) };
    l.links.push(link);
  } else {
    link.key = key; if (named) link.name = name; if (mask) link.mask = mask;
  }
  used?.add(link);
  const acc = l.accounts[link.account];
  if (!acc.sources.includes(source)) acc.sources.push(source);
  if (!acc.institution && inst) acc.institution = inst;
  if (!acc.mask && mask) acc.mask = mask;
  if (acc.kind === 'other' && kind !== 'other' && !acc.user.kind) acc.kind = kind;
  return acc;
}

// Credit cards and loans are kept as negative balances (what is owed), whatever sign the source used. A source writes what is
// owed with one sign, so the sign most of a batch's cards and loans carry is that source's: a balance with the other sign is an
// overpayment, money the bank owes back, and stays an asset. With no majority every card and loan balance counts as owed.
const isDebt = (kind) => kind === 'credit' || kind === 'loan';
export function owedSign(balances) {
  const xs = balances.filter((b) => typeof b === 'number' && b !== 0);
  const neg = xs.filter((b) => b < 0).length;
  return neg * 2 > xs.length ? -1 : neg * 2 < xs.length ? 1 : 0;
}
const signed = (kind, b, owed) => (b === null || !isDebt(kind) ? b : owed === -1 ? b : owed === 1 ? -b : -Math.abs(b));
function setBalance(l, acc, source, balance, limit, now, day, owed = 0) {
  if (balance === null) return;
  acc.bySource[source] = { balance: signed(acc.user.kind || acc.kind, balance, owed), at: now, ...(limit !== null ? { limit } : {}) };
  const latest = Object.values(acc.bySource).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  acc.balance = latest.balance;
  if (latest.limit !== undefined) acc.limit = latest.limit;
  acc.updatedAt = now;
  (l.balances[day] ||= {})[acc.id] = acc.balance;
}

// ---------- merging what a source sends ----------

const near = (a, b, pct) => Math.abs(a - b) <= Math.abs(b) * pct + 0.005;

// Rows by account and day, so a new row is only compared with the rows a few days around it.
function dayIndex(rows) {
  const ix = new Map();
  for (const t of rows) put(ix, t);
  return ix;
}
function put(ix, t) {
  let days = ix.get(t.account);
  if (!days) ix.set(t.account, (days = new Map()));
  const xs = days.get(t.date);
  if (xs) xs.push(t); else days.set(t.date, [t]);
}
function drop(ix, t) {
  const xs = ix.get(t.account)?.get(t.date);
  const i = xs ? xs.indexOf(t) : -1;
  if (i >= 0) xs.splice(i, 1);
}
const move = (ix, t, change) => { drop(ix, t); Object.assign(t, change); put(ix, t); };
// The rows of an account within span days of a day, the nearest days first.
function around(ix, account, date, span) {
  const days = ix.get(account);
  if (!days) return [];
  const out = [];
  for (let i = 0; i <= span; i++) {
    for (const d of i ? [addDays(date, -i), addDays(date, i)] : [date]) { const xs = days.get(d); if (xs) out.push(...xs); }
  }
  return out;
}

function mergeOne(l, byDay, byId, r, counts) {
  const keep = (t) => {
    if (!t.userCategory) t.category = r.category;
    t.excluded = t.userExcluded ?? (r.excluded ?? groupOf(t.category) === 'transfer');
    if (r.note && !t.note) t.note = r.note;
    t.srcCategory = r.srcCategory || t.srcCategory;
  };
  // The same row again from the same source: updated in place.
  let t = byId.get(r.sid);
  if (t) {
    move(byDay, t, { date: r.date, amount: r.amount, pending: r.pending, raw: r.raw, name: r.name });
    keep(t); counts.updated++; return;
  }
  // A posted row for one that was pending: it replaces it (the amount may change with a tip).
  if (!r.pending) {
    t = around(byDay, r.account, r.date, 6).find((x) => x.pending && Math.sign(x.amount) === Math.sign(r.amount) && near(r.amount, x.amount, 0.2)
      && sourcesOf(x).includes(r.source) && similarNames(x.name, r.name));
    if (t) {
      t.ids.push(r.sid); byId.set(r.sid, t);
      move(byDay, t, { date: r.date, amount: r.amount, pending: false, raw: r.raw, name: r.name });
      keep(t); counts.updated++; return;
    }
  }
  // The same purchase from another source: one row, two ids.
  t = around(byDay, r.account, r.date, 3).find((x) => Math.sign(x.amount) === Math.sign(r.amount)
    && (x.amount === r.amount || ((x.pending || r.pending) && near(r.amount, x.amount, 0.2)))
    && !sourcesOf(x).includes(r.source) && similarNames(x.name, r.name));
  if (t) {
    t.ids.push(r.sid); byId.set(r.sid, t);
    if (t.pending && !r.pending) move(byDay, t, { date: r.date, amount: r.amount, pending: false });
    counts.merged++; return;
  }
  t = { id: r.sid, ids: [r.sid], date: r.date, name: r.name, raw: r.raw, amount: r.amount, category: r.category, account: r.account, pending: r.pending,
    excluded: r.excluded ?? groupOf(r.category) === 'transfer', reviewed: false, ...(r.note ? { note: r.note } : {}), ...(r.srcCategory ? { srcCategory: r.srcCategory } : {}),
    ...(r.excluded !== undefined ? { userExcluded: r.excluded } : {}) };
  l.transactions.push(t); byId.set(r.sid, t);
  put(byDay, t);
  counts.added++;
}

// A row's account: an object as sent, the id the source gave it with its accounts, or a name.
function refOf(l, source, account, fallback) {
  if (account && typeof account === 'object') return account;
  if (typeof account === 'string' && l.links.some((k) => k.source === source && k.key === `id:${clean(account, 80)}`)) return { id: account };
  return { name: account || fallback };
}

// Everything a source sends comes in here: accounts (balances), transactions and holdings. Amounts are signed: negative
// is money out. Returns what changed; accounts is how many ledger accounts it touched.
// from: the first day the source was asked for, so its rows are complete from then on (see covered).
export function ingest(l, { source, accounts = [], transactions = [], holdings = null, asOf = null, from = null, now = new Date().toISOString(), today = now.slice(0, 10) }) {
  const counts = { accounts: 0, added: 0, updated: 0, merged: 0, skipped: 0 };
  const day = isDay(asOf) ? asOf : today;
  const touched = new Set();
  const linked = [];
  const used = new Set();
  for (const a of accounts) {
    if (!a || !clean(a.name || a.id)) { counts.skipped++; continue; }
    linked.push([linkAccount(l, source, a, now, used), a]);
  }
  const owed = owedSign(linked.filter(([acc]) => isDebt(acc.user.kind || acc.kind)).map(([, a]) => num(a.balance)));
  for (const [acc, a] of linked) {
    setBalance(l, acc, source, num(a.balance), num(a.limit), now, day, owed);
    touched.add(acc.id);
  }
  const byDay = dayIndex(l.transactions);
  const byId = new Map();
  for (const t of l.transactions) for (const id of t.ids) byId.set(id, t);
  const seen = new Map();
  const oldest = addDays(today, -KEEP_DAYS);
  for (const x of transactions) {
    const amount = num(x?.amount);
    if (!x || !isDay(x.date) || x.date < oldest || amount === null || amount === 0 || !clean(x.name)) { counts.skipped++; continue; }
    const ref = refOf(l, source, x.account, 'Imported');
    const acc = linkAccount(l, source, ref, now);
    touched.add(acc.id);
    const raw = clean(x.name, 80);
    // Without an id from the source, the row is known by what it says, and by the source's own name for its account (so
    // a merge of two accounts never changes it).
    const where = `${ref.id || ''}|${norm(ref.name)}|${maskOf(ref.mask) || ''}`;
    let sid = x.id ? `${source}#${clean(x.id, 80)}` : `${source}#h${hash(`${x.date}|${amount}|${raw.toLowerCase()}|${where}`)}`;
    // Two real same-day charges with the same text from one source stay two.
    const n = (seen.get(sid) || 0) + 1; seen.set(sid, n);
    if (n > 1) sid = `${sid}-${n}`;
    const name = cleanName(x.name);
    const srcCategory = x.category ? clean(x.category, 60) : '';
    const category = isCategory(x.categoryId) ? x.categoryId : categorize({ name, srcCategory, amount, kind: acc.user?.kind || acc.kind }, l.rules);
    mergeOne(l, byDay, byId, { sid, source, account: acc.id, date: x.date, name, raw, amount, pending: Boolean(x.pending), category, srcCategory,
      ...(x.excluded === true ? { excluded: true } : {}), ...(x.note ? { note: clean(x.note, 200) } : {}) }, counts);
  }
  if (Array.isArray(holdings)) {
    l.holdings = holdings.filter((h) => h && clean(h.name || h.symbol) && num(h.value) !== null).slice(0, 500).map((h) => {
      const ref = refOf(l, source, h.account, 'Investments');
      const acc = linkAccount(l, source, ref.id || ref.kind ? ref : { ...ref, kind: 'investment' }, now);
      touched.add(acc.id);
      return { account: acc.id, ...(h.symbol ? { symbol: clean(h.symbol, 12).toUpperCase() } : {}), name: clean(h.name || h.symbol), quantity: num(h.quantity), value: num(h.value), costBasis: num(h.costBasis) };
    });
  }
  counts.accounts = touched.size;
  trim(l, today);
  l.syncs.push({ at: now, source, accounts: counts.accounts, added: counts.added, updated: counts.updated, merged: counts.merged, skipped: counts.skipped });
  l.syncs = l.syncs.slice(-50);
  l.synced[source] = now;
  if (isDay(from) && !(l.covered[source] <= from)) l.covered[source] = from;
  return counts;
}

// Three years of transactions and 400 days of balances are kept.
const KEEP_DAYS = 3 * 366;
function trim(l, today) {
  const oldest = addDays(today, -KEEP_DAYS);
  l.transactions = l.transactions.filter((t) => t.date >= oldest);
  const days = Object.keys(l.balances).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 400))) delete l.balances[d];
}

// ---------- what the person changes ----------

export function editTransaction(l, { id, category, always, excluded, reviewed, note }) {
  const t = l.transactions.find((x) => x.id === id || x.ids?.includes(id));
  if (!t) throw new Error('No such transaction');
  let changed = 0;
  let touched = false;
  if (category !== undefined) {
    if (!isCategory(category)) throw new Error('No such category');
    t.category = category; t.userCategory = true;
    if (t.userExcluded === undefined) t.excluded = groupOf(category) === 'transfer';
    touched = true;
    if (always) {
      const merchant = t.name.toLowerCase();
      l.rules = [...l.rules.filter((r) => r.merchant !== merchant), { merchant, category }].slice(-500);
      for (const x of l.transactions) {
        if (x === t || x.userCategory || x.name.toLowerCase() !== merchant || x.category === category) continue;
        x.category = category;
        if (x.userExcluded === undefined) x.excluded = groupOf(category) === 'transfer';
        changed++;
      }
    }
  }
  if (typeof excluded === 'boolean') { t.excluded = excluded; t.userExcluded = excluded; touched = true; }
  if (typeof reviewed === 'boolean') { t.reviewed = reviewed; touched = true; }
  if (note !== undefined) {
    const n = clean(note, 200);
    if (n) t.note = n; else delete t.note;
    touched = true;
  }
  return changed + (touched ? 1 : 0);
}

export function markReviewed(l, ids) {
  let changed = 0;
  const want = ids === 'all' ? null : new Set(Array.isArray(ids) ? ids : []);
  for (const t of l.transactions) if (!t.reviewed && (!want || want.has(t.id))) { t.reviewed = true; changed++; }
  return changed;
}

export function setBudget(l, category, amount) {
  if (!isCategory(category) || groupOf(category) !== 'spend') throw new Error('Budgets are for spending categories');
  if (amount === null) { delete l.budgets[category]; return; }
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 1_000_000) throw new Error('A budget is between 0 and 1,000,000');
  l.budgets[category] = r2(amount);
}

export function hideRecurring(l, id, hidden) {
  const s = new Set(l.hiddenRecurring);
  if (hidden) s.add(String(id).slice(0, 40)); else s.delete(id);
  l.hiddenRecurring = [...s].slice(-500);
}

// Rename, hide, fold another account into this one (the same account from two sources), or take one source back out.
export function editAccount(l, { id, merge, split, hidden, name, kind }, now = new Date().toISOString()) {
  const acc = l.accounts[id];
  if (!acc) throw new Error('No such account');
  if (merge !== undefined) {
    const other = l.accounts[merge];
    if (!other || merge === id) throw new Error('Choose another account to merge');
    for (const k of l.links) if (k.account === merge) k.account = id;
    for (const t of l.transactions) if (t.account === merge) t.account = id;
    for (const d of Object.values(l.balances)) if (d[merge] !== undefined) { if (d[id] === undefined) d[id] = d[merge]; delete d[merge]; }
    for (const h of l.holdings) if (h.account === merge) h.account = id;
    acc.sources = [...new Set([...acc.sources, ...other.sources])];
    acc.bySource = { ...other.bySource, ...acc.bySource };
    if (!acc.mask && other.mask) acc.mask = other.mask;
    if (!acc.institution && other.institution) acc.institution = other.institution;
    delete l.accounts[merge];
    dedupe(l, id);
  }
  if (split !== undefined) {
    const source = String(split?.source || '');
    const moving = l.links.filter((k) => k.account === id && k.source === source);
    if (!moving.length || acc.sources.length < 2) throw new Error('That account has only one source');
    const nid = `a${hash(`${source}|split|${id}|${now}`, 10)}`;
    l.accounts[nid] = { ...structuredClone(acc), id: nid, sources: [source], bySource: acc.bySource[source] ? { [source]: acc.bySource[source] } : {}, user: {}, hidden: false };
    l.accounts[nid].balance = l.accounts[nid].bySource[source]?.balance ?? null;
    for (const k of moving) k.account = nid;
    acc.sources = acc.sources.filter((s) => s !== source);
    delete acc.bySource[source];
    const rest = Object.values(acc.bySource).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    acc.balance = rest?.balance ?? acc.balance;
    const copies = [];
    for (const t of l.transactions) {
      if (t.account !== id) continue;
      const mine = t.ids.filter((x) => sourceOf(x) === source);
      if (!mine.length) continue;
      if (mine.length === t.ids.length) { t.account = nid; continue; }
      t.ids = t.ids.filter((x) => sourceOf(x) !== source);
      if (!t.ids.includes(t.id)) t.id = t.ids[0];
      copies.push({ ...structuredClone(t), id: mine[0], ids: mine, account: nid });
    }
    l.transactions.push(...copies);
  }
  if (typeof hidden === 'boolean') acc.hidden = hidden;
  if (name !== undefined) { const n = clean(name); if (n) acc.user.name = n; else delete acc.user.name; }
  if (kind !== undefined) {
    if (kind === null) delete acc.user.kind;
    else if (!KINDS.includes(kind)) throw new Error('No such kind');
    else acc.user.kind = kind;
  }
}

// After two accounts become one: the rows both sources had are folded together.
function dedupe(l, account) {
  const rows = l.transactions.filter((t) => t.account === account).sort((a, b) => a.date.localeCompare(b.date));
  const ix = dayIndex(rows);
  const gone = new Set();
  for (const a of rows) {
    if (gone.has(a)) continue;
    for (const b of around(ix, account, a.date, 3)) {
      if (a === b || gone.has(b)) continue;
      const sa = sourcesOf(a); const sb = sourcesOf(b);
      if (sb.some((s) => sa.includes(s))) continue;
      if (Math.sign(a.amount) !== Math.sign(b.amount)) continue;
      if (!(a.amount === b.amount || ((a.pending || b.pending) && near(b.amount, a.amount, 0.2)))) continue;
      if (Math.abs(daysBetween(a.date, b.date)) > 3 || !similarNames(a.name, b.name)) continue;
      a.ids.push(...b.ids);
      if (b.userCategory && !a.userCategory) { a.category = b.category; a.userCategory = true; }
      if (b.note && !a.note) a.note = b.note;
      a.reviewed = a.reviewed || b.reviewed;
      gone.add(b);
    }
  }
  if (gone.size) l.transactions = l.transactions.filter((t) => !gone.has(t));
}

// ---------- what the Money page shows ----------

const visible = (l) => {
  const hidden = new Set(Object.values(l.accounts).filter((a) => a.hidden).map((a) => a.id));
  return l.transactions.filter((t) => !hidden.has(t.account));
};
const spendOf = (t) => !t.excluded && groupOf(t.category) === 'spend';
const incomeOf = (t) => !t.excluded && groupOf(t.category) === 'income';
const sumOut = (xs) => r2(-xs.reduce((s, t) => s + t.amount, 0));
const sumIn = (xs) => r2(xs.reduce((s, t) => s + t.amount, 0));

export function netWorthOf(l) {
  const xs = Object.values(l.accounts).filter((a) => !a.hidden && typeof a.balance === 'number');
  return xs.length ? r2(xs.reduce((s, a) => s + a.balance, 0)) : null;
}

function netWorthTrend(l, today, history = {}) {
  const from = addDays(today, -180);
  const hidden = new Set(Object.values(l.accounts).filter((a) => a.hidden).map((a) => a.id));
  const days = Object.keys(l.balances).sort();
  const last = {};
  const out = [];
  for (const d of days) {
    for (const [id, v] of Object.entries(l.balances[d])) if (l.accounts[id] && !hidden.has(id)) last[id] = v;
    if (d >= from && d <= today) out.push({ day: d, value: r2(Object.values(last).reduce((s, v) => s + v, 0)) });
  }
  if (out.length >= 2) return out;
  // Until the ledger has two days, the daily history fills in. Days before the ledger began hold a source's own net worth,
  // counted another way (Copilot leaves out homes and manual accounts), so they are left out once it has begun; and one
  // point is no trend.
  const began = days[0];
  const old = Object.entries(history.days || {}).filter(([d, v]) => d >= from && d <= today && (!began || d >= began) && typeof v?.netWorth === 'number')
    .sort().map(([d, v]) => ({ day: d, value: v.netWorth }));
  return old.length >= 2 ? old : [];
}

export function overview(l, today, { snapshot = null, history = {} } = {}) {
  const month = today.slice(0, 7);
  const prev = prevMonth(month);
  const dayN = +today.slice(8, 10);
  const txns = visible(l);
  const hasTx = txns.length > 0;
  const spend = txns.filter(spendOf);
  const inMonth = (t, ym, upTo) => t.date.startsWith(ym) && +t.date.slice(8, 10) <= upTo;
  const days = monthDays(month); const prevDays = monthDays(prev);
  const cumulative = (ym, n) => {
    const per = Array(n + 1).fill(0);
    for (const t of spend) if (t.date.startsWith(ym)) per[+t.date.slice(8, 10)] -= t.amount;
    let run = 0;
    return per.map((v) => r2((run += v)));
  };
  const cur = cumulative(month, days); const old = cumulative(prev, prevDays);
  const pace = hasTx ? Array.from({ length: days }, (_, i) => ({ day: i + 1, thisMonth: i + 1 <= dayN ? cur[i + 1] : null, lastMonth: old[Math.min(i + 1, prevDays)] })) : [];
  const byCat = new Map();
  for (const t of spend) if (inMonth(t, month, dayN)) byCat.set(t.category, (byCat.get(t.category) || 0) - t.amount);
  const budgetVals = Object.values(l.budgets);
  const up = recurring(l, today).filter((r) => r.active && r.flow === 'out' && r.next >= today && r.next <= addDays(today, 14))
    .map((r) => ({ id: r.id, name: r.name, amount: r.amount, due: r.next, category: r.category }));
  const snap = snapshot || {};
  const sm = snap.month || {};
  return {
    month, label: monthLabel(month),
    spent: hasTx ? sumOut(spend.filter((t) => inMonth(t, month, dayN))) : sm.spent ?? null,
    lastMonthSameDay: hasTx ? sumOut(spend.filter((t) => inMonth(t, prev, dayN))) : sm.lastMonth ?? null,
    income: hasTx ? sumIn(txns.filter((t) => incomeOf(t) && inMonth(t, month, dayN))) : null,
    pace,
    budgetTotal: budgetVals.length ? r2(budgetVals.reduce((s, v) => s + v, 0)) : null,
    netWorth: Object.keys(l.accounts).length ? netWorthOf(l) : snap.netWorth ?? null,
    netWorthTrend: netWorthTrend(l, today, history),
    toReview: txns.filter((t) => !t.reviewed).length,
    topCategories: hasTx
      ? [...byCat].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, v]) => ({ id, label: CAT.get(id)?.label || id, spent: r2(v), budget: l.budgets[id] ?? null }))
      : (sm.categories || []).slice(0, 6).map((c) => { const id = categoryFromText(c.name) || 'other'; return { id, label: c.name, spent: c.spent, budget: l.budgets[id] ?? null }; }),
    upcoming: hasTx ? up : (snap.upcoming || []).map((u, i) => ({ id: `snap${i}`, name: u.name, amount: u.amount, due: u.due, category: null })),
  };
}

export function budgets(l, today) {
  const month = today.slice(0, 7);
  const full = [prevMonth(month)];
  full.push(prevMonth(full[0]), prevMonth(prevMonth(full[0])));
  const txns = visible(l);
  const spend = txns.filter(spendOf);
  const withData = full.filter((ym) => txns.some((t) => t.date.startsWith(ym)));
  const frac = +today.slice(8, 10) / monthDays(month);
  const ids = new Set([...Object.keys(l.budgets), ...spend.filter((t) => t.date >= `${full[2]}-01`).map((t) => t.category)]);
  return [...ids].filter((id) => groupOf(id) === 'spend' && CAT.has(id)).map((id) => {
    const mine = spend.filter((t) => t.category === id);
    const spent = sumOut(mine.filter((t) => t.date.startsWith(month)));
    const budget = l.budgets[id] ?? null;
    let pace = null;
    if (budget !== null) {
      const expected = budget * frac;
      pace = spent > budget || (expected > 0 && spent > expected * 1.1) ? 'over' : expected > 0 && spent < expected * 0.9 ? 'under' : 'on';
      if (budget === 0 && spent === 0) pace = 'on';
    }
    return { id, label: CAT.get(id).label, budget, spent: Math.max(0, spent), lastMonth: Math.max(0, sumOut(mine.filter((t) => t.date.startsWith(full[0])))),
      avg3: withData.length ? r2(Math.max(0, withData.reduce((s, ym) => s + sumOut(mine.filter((t) => t.date.startsWith(ym))), 0)) / withData.length) : null, pace };
  }).sort((a, b) => b.spent - a.spent || (b.budget ?? 0) - (a.budget ?? 0));
}

const CADENCE = [['week', 6, 8, 7], ['2 weeks', 13, 16, 14], ['month', 27, 33, 0], ['quarter', 85, 97, 0], ['year', 355, 375, 0]];
const nextOf = (last, every) => (every === 'week' ? addDays(last, 7) : every === '2 weeks' ? addDays(last, 14)
  : every === 'month' ? addMonths(last, 1) : every === 'quarter' ? addMonths(last, 3) : addMonths(last, 12));
const SPAN = { week: 7, '2 weeks': 14, month: 31, quarter: 92, year: 366 };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Charges and income that come back at a steady rhythm, with a steady amount.
function recurringGroups(l, today) {
  const groups = new Map();
  for (const t of visible(l)) {
    if (t.pending || t.excluded || groupOf(t.category) === 'transfer') continue;
    const flow = t.amount < 0 ? 'out' : 'in';
    const key = `${t.name.toLowerCase()}|${t.account}|${flow}`;
    const g = groups.get(key) || []; g.push(t); groups.set(key, g);
  }
  const out = [];
  for (const [key, all] of groups) {
    const byDay = new Map();
    for (const t of all.sort((a, b) => a.date.localeCompare(b.date))) byDay.set(t.date, t);
    const xs = [...byDay.values()];
    if (xs.length < 2) continue;
    const gaps = xs.slice(1).map((t, i) => daysBetween(xs[i].date, t.date));
    const mid = median(gaps);
    const c = CADENCE.find(([, lo, hi]) => mid >= lo && mid <= hi);
    if (!c) continue;
    const [every, lo, hi] = c;
    if (xs.length < (every === 'year' ? 2 : 3)) continue;
    if (gaps.filter((g) => g >= lo && g <= hi).length < Math.ceil(gaps.length * 0.8)) continue;
    const amounts = xs.map((t) => Math.abs(t.amount));
    const med = median(amounts);
    if (amounts.filter((a) => Math.abs(a - med) <= med * 0.25).length < Math.ceil(amounts.length * 0.8)) continue;
    const last = xs.at(-1);
    const next = nextOf(last.date, every);
    out.push({ id: `r${hash(key, 10)}`, name: last.name, category: last.category, amount: r2(Math.abs(last.amount)), every, last: last.date, next,
      account: last.account, flow: last.amount < 0 ? 'out' : 'in', active: daysBetween(next, today) <= SPAN[every],
      history: xs.slice(-12).map((t) => ({ date: t.date, amount: r2(Math.abs(t.amount)) })), txns: all.map((t) => t.id) });
  }
  return out;
}

export function recurring(l, today) {
  const hidden = new Set(l.hiddenRecurring);
  return recurringGroups(l, today).filter((r) => !hidden.has(r.id)).map(({ txns, ...r }) => r).sort((a, b) => a.next.localeCompare(b.next));
}

export function cashflow(l, today) {
  const txns = visible(l);
  const months = [today.slice(0, 7)];
  while (months.length < 12) months.unshift(prevMonth(months[0]));
  return months.map((ym) => {
    const xs = txns.filter((t) => t.date.startsWith(ym));
    const income = sumIn(xs.filter(incomeOf)); const spent = sumOut(xs.filter(spendOf));
    return { month: ym, label: monthLabel(ym, 'short'), income, spent, net: r2(income - spent) };
  });
}

const KIND_ORDER = { cash: 0, credit: 1, investment: 2, loan: 3, other: 4 };
export function accounts(l, today) {
  const from = addDays(today, -90);
  const days = Object.keys(l.balances).sort().filter((d) => d >= from);
  return Object.values(l.accounts).map((a) => ({
    id: a.id, name: a.user?.name || a.name, kind: a.user?.kind || a.kind, ...(a.institution ? { institution: a.institution } : {}), ...(a.mask ? { mask: a.mask } : {}),
    balance: a.balance, limit: a.limit ?? null, updatedAt: a.updatedAt, sources: a.sources, hidden: Boolean(a.hidden),
    trend: days.filter((d) => l.balances[d][a.id] !== undefined).map((d) => ({ day: d, balance: l.balances[d][a.id] })),
  })).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || Math.abs(b.balance ?? 0) - Math.abs(a.balance ?? 0));
}

export const holdings = (l) => l.holdings.map((h) => ({ account: h.account, symbol: h.symbol || null, name: h.name, quantity: h.quantity ?? null, value: h.value, costBasis: h.costBasis ?? null }));

export function transactions(l, today, { month, q, category, account, review } = {}) {
  const ofAccount = account && l.accounts[account];
  let xs = ofAccount ? l.transactions.filter((t) => t.account === account) : visible(l);
  const months = [...new Set(xs.map((t) => t.date.slice(0, 7)))].sort().reverse();
  const query = String(q || '').trim().toLowerCase().slice(0, 80);
  const flagged = review === '1' || review === true;
  if (/^\d{4}-\d{2}$/.test(month || '')) xs = xs.filter((t) => t.date.startsWith(month));
  else if (!query && !flagged && !category && !ofAccount) xs = xs.filter((t) => t.date.startsWith(months[0] || today.slice(0, 7)));
  if (query) xs = xs.filter((t) => `${t.name} ${t.raw} ${t.note || ''}`.toLowerCase().includes(query));
  if (category && isCategory(category)) xs = xs.filter((t) => t.category === category);
  if (flagged) xs = xs.filter((t) => !t.reviewed);
  const rec = new Map();
  const hidden = new Set(l.hiddenRecurring);
  for (const r of recurringGroups(l, today)) if (!hidden.has(r.id)) for (const id of r.txns) rec.set(id, r.id);
  const list = xs.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(0, 2000).map((t) => ({
    id: t.id, date: t.date, name: t.name, raw: t.raw, amount: t.amount, category: t.category, account: t.account,
    accountName: l.accounts[t.account]?.user?.name || l.accounts[t.account]?.name || 'Account', pending: Boolean(t.pending), sources: sourcesOf(t),
    excluded: Boolean(t.excluded), reviewed: Boolean(t.reviewed), ...(t.note ? { note: t.note } : {}), ...(t.srcCategory ? { srcCategory: t.srcCategory } : {}),
    userCategory: Boolean(t.userCategory), recurring: rec.get(t.id) || null,
  }));
  return { list, months, total: xs.length };
}

// When a source last sent anything (each source's last time is kept apart from the last 50 syncs).
export const lastSync = (l, source) => (source ? l.synced[source] : null) || [...l.syncs].reverse().find((s) => !source || s.source === source)?.at || null;
export const lastTransaction = (l, source) => l.transactions.filter((t) => !source || sourcesOf(t).includes(source)).reduce((m, t) => (t.date > m ? t.date : m), '') || null;
