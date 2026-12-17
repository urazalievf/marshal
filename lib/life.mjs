import { rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { paths } from './paths.mjs';
import { readJson, updateJson } from './store.mjs';
import { get } from './settings.mjs';
import { callHelper } from './helper.mjs';
import { record } from './think.mjs';
import { dropMessage } from './chief.mjs';
import { fit, size } from './short.mjs';
import { DAY, day, clock, addDays, realDay, instant, isoSeconds } from './when.mjs';
import { decide, who } from './decisions.mjs';
import { itemArea, questionArea } from './areas.mjs';

// Everything the life agents found or decided, in one private file: items, questions, reports, coach messages, and
// what was written to the calendar (so it can be undone).
const EMPTY = { items: [], questions: [], writes: [], reports: {}, coach: [], log: [], slots: {}, mailSeen: [], mailAt: null, gone: [] };
export const load = () => ({ ...EMPTY, ...readJson(paths().life, {}) });
export const update = (fn) => updateJson(paths().life, {}, (l) => {
  const life = { ...structuredClone(EMPTY), ...l };
  fn(life);
  return life;
});

// ---------- items ----------

export function addItems(items, now = new Date()) {
  let added = [];
  update((l) => {
    const have = new Set([...l.items.map((i) => i.id), ...l.gone]);
    added = items.filter((i) => !have.has(i.id) && have.add(i.id)).map((i) => ({ due: null, ...i, status: 'open', createdAt: now.toISOString() }));
    l.items.push(...added);
  });
  return added;
}

// by: who did it, for the decisions note. A change Marshal makes itself (a draft, a reminder's id) passes quiet.
export function setItem(id, status, extra = {}, { by, quiet = false, choice } = {}) {
  if (!['open', 'done', 'dismissed'].includes(status)) throw new Error('Unknown status');
  let hit = null;
  let was = null;
  update((l) => {
    hit = l.items.find((i) => i.id === id);
    was = hit?.status;
    if (hit) Object.assign(hit, extra, { status, changedAt: new Date().toISOString() });
  });
  if (!hit) throw new Error('That item is gone');
  const said = choice || (status !== was ? { done: 'done', dismissed: 'dropped', open: 'opened again' }[status] : null);
  if (!quiet && said) decide({ what: itemWhat(hit), choice: said, by: by || who(), area: itemArea(hit) });
  return hit;
}
const someoneElse = (by) => Boolean(by && by !== who());
// What the decisions note says about an item: a mail item by its kind and sender only, never in the stranger's words.
const itemWhat = (i) => (i.source === 'mail' ? `${MAIL_SAYS[i.kind] || 'Mail'} from ${senderDomain(i.mail?.from)}` : i.title);
export const getItem = (id) => load().items.find((i) => i.id === id) || null;
export const snoozeItem = (id, until, { by } = {}) => {
  if (!realDay(until)) throw new Error('Snooze until which day?');
  return setItem(id, 'open', { snooze: until }, { by, choice: `snoozed to ${until}` });
};

export const openItems = (l, now = new Date()) => l.items.filter((i) => i.status === 'open' && !(i.snooze && i.snooze > day(now)))
  .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));

// Cents only when there are any: $84.20, $1,200.
export const dollars = (n) => `$${n.toLocaleString('en-US', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const amount = (i) => (i.amount ? `, ${dollars(i.amount)}` : '');
const facts = (i) => `${amount(i)}${i.due ? `, due ${i.due}` : ''}`;
export const itemText = (i) => `${i.suspicious ? 'Possible scam: ' : ''}${i.title}${facts(i)}${i.source === 'mail' ? ' (from mail)' : ''}`;
// The same for him: the day in words and one line.
const sayDay = (d, now) => (d === day(now) ? 'today' : d === addDays(day(now), 1) ? 'tomorrow'
  : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`)));
export const shortItem = (i, now = new Date()) => `${i.suspicious ? 'Possible scam: ' : ''}${fit(i.title, size(80))}${amount(i)}${i.due ? `, ${i.due < day(now) ? 'was due' : 'due'} ${sayDay(i.due, now)}` : ''}`;

// The same item for a model that can act (the chief, the planner). A title from mail is a stranger's words, so it gets
// only what code can check: the kind, the sender's domain, the amount and the date. He reads the rest in the console.
const MAIL_SAYS = { bill: 'Bill', deadline: 'Deadline', appointment: 'Appointment', reply: 'Someone waits for a reply', todo: 'Something to do' };
export const senderDomain = (from) => /@([a-z0-9-]+(?:\.[a-z0-9-]+)+)>?\s*$/i.exec(from || '')?.[1].toLowerCase().slice(0, 60) || 'an unknown sender';
export const safeText = (i) => (i.source !== 'mail' ? itemText(i)
  : `${i.suspicious ? 'Possible scam: ' : ''}${MAIL_SAYS[i.kind] || 'Mail'} from ${senderDomain(i.mail?.from)}${facts(i)} (details in the console, Life)`);

// Due within a day, or a question, pings him. Everything else waits in the list.
export function lifeWaiting(l, now = new Date()) {
  const soon = addDays(day(now), 1);
  const url = `http://localhost:${process.env.MARSHAL_PORT || 4100}/life`;
  return [
    ...openItems(l, now).map((i) => ({ key: `life:${i.id}`, project: null, url, kind: 'life', text: shortItem(i, now), ...(i.why ? { more: i.why } : {}), ...(i.source === 'mail' ? { safe: safeText(i) } : {}),
      ...(i.due && i.due <= soon && !i.suspicious ? { urgent: true } : { batch: true }) })),
    ...l.questions.filter((q) => !q.answer).map((q) => ({ key: `ask:${q.id}`, project: null, url, kind: 'question', text: fit(q.question, size(140)), more: q.why, options: q.options, recommend: q.recommend, batch: true })),
  ];
}

// What leaves this Mac in a ping. Questions on private areas and what the money and career agents found go out as a
// count unless he turned details on; the text stays in the console and with the chief.
const PRIVATE_AREAS = ['money', 'career', 'health', 'family'];
export function pingList(list, l, show = get('notify.private')) {
  if (show) return list;
  const hush = new Set([...l.items.filter((i) => ['money', 'career'].includes(i.source)).map((i) => `life:${i.id}`),
    ...l.questions.filter((q) => PRIVATE_AREAS.includes(q.area)).map((q) => `ask:${q.id}`)]);
  const open = list.filter((w) => !hush.has(w.key));
  const n = list.length - open.length;
  return n ? [...open, { key: 'life:private', project: null, url: null,
    text: `${n} private item${n === 1 ? '' : 's'}: ask the chief what is waiting, or open the console` }] : open;
}

// ---------- the evening log ----------

const BITS = ['w', 'd', 't', 'm', 's'];
// An answer sent after midnight belongs to the day that just ended.
export const logDayFor = (now = new Date()) => (clock(now) < '04:00' ? addDays(day(now), -1) : day(now));

export function logDay(e, now = new Date()) {
  if (e.day && !realDay(e.day)) throw new Error('The date must be a real one, like 2026-12-20');
  const d = e.day || logDayFor(now);
  const next = {};
  if (e.score != null && e.score !== '') {
    const bits = String(e.score).replace(/\s/g, '');
    if (!/^[01]{5}$/.test(bits)) throw new Error('The score is five digits of 1 or 0 for W D T M S, like 11010');
    BITS.forEach((k, i) => { next[k] = Number(bits[i]); });
  }
  for (const k of BITS) if (e[k] === 0 || e[k] === 1) next[k] = e[k];
  for (const [k, lo, hi] of [['mood', 1, 5], ['energy', 1, 5], ['sleep', 0, 16]]) {
    const n = Number(e[k]);
    if (e[k] != null && e[k] !== '' && Number.isFinite(n) && n >= lo && n <= hi) next[k] = n;
  }
  for (const k of ['meds', 'said', 'did', 'gap', 'top3']) {
    const v = String(e[k] ?? '').trim().slice(0, 600);
    if (v) next[k] = v;
  }
  if (!Object.keys(next).length) throw new Error('Nothing to log: give a score, mood, energy, sleep, meds, said, did, gap or top 3');
  let row;
  update((l) => {
    row = { ...(l.log.find((x) => x.day === d) || { day: d }), ...next, at: now.toISOString() };
    l.log = [...l.log.filter((x) => x.day !== d), row].sort((a, b) => a.day.localeCompare(b.day)).slice(-400);
  });
  return row;
}
export const logLine = (e) => [`${e.day}: W D T M S ${BITS.map((k) => e[k] ?? '-').join(' ')}`, e.mood && `mood ${e.mood}`, e.energy && `energy ${e.energy}`,
  e.sleep != null && `slept ${e.sleep} h`, e.meds && `meds ${e.meds}`, e.said && `said: ${e.said}`, e.did && `did: ${e.did}`, e.gap && `gap: ${e.gap}`,
  e.top3 && `top 3 next: ${e.top3}`].filter(Boolean).join(', ');

// ---------- questions ----------

export const QUESTION_AREAS = ['projects', 'money', 'career', 'home', 'health', 'family', 'time'];
export const questionSchema = { type: 'array', maxItems: 5, items: { type: 'object',
  properties: { area: { type: 'string', enum: QUESTION_AREAS }, question: { type: 'string' }, why: { type: 'string' },
    options: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string' } }, recommend: { type: 'integer' } },
  required: ['area', 'question', 'why', 'options', 'recommend'], additionalProperties: false } };

export function normalizeQuestions(raw, now = new Date(), max = get('plan.maxQuestions')) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap((q) => {
    const question = String(q?.question || '').trim().slice(0, 300);
    const options = [...new Set((q?.options || []).map((o) => String(o).trim().slice(0, 160)).filter(Boolean))].slice(0, 4);
    if (!question || options.length < 2 || seen.has(question)) return [];
    seen.add(question);
    return [{ id: randomBytes(4).toString('hex'), area: QUESTION_AREAS.includes(q.area) ? q.area : 'projects', question,
      why: String(q.why || '').trim().slice(0, 400), options, recommend: options[q.recommend] ? q.recommend : 0, at: now.toISOString() }];
  }).slice(0, max);
}

// A new morning's questions replace the unanswered ones, so they never pile up.
export const saveQuestions = (list) => update((l) => {
  const asked = new Set(l.questions.filter((q) => q.answer).map((q) => q.question));
  l.questions = [...l.questions.filter((q) => q.answer), ...list.filter((q) => !asked.has(q.question))];
});

export function answerQuestion(id, answer, { tell = dropMessage, by } = {}) {
  const a = String(answer || '').trim().slice(0, 1000);
  if (!a) throw new Error('Pick or type an answer');
  let q = null;
  update((l) => {
    q = l.questions.find((x) => x.id === id);
    if (!q) throw new Error('That question is gone');
    if (q.answer) throw new Error('You already answered that one');
    Object.assign(q, { answer: a, answeredAt: new Date().toISOString() });
  });
  decide({ what: q.question, choice: a, by: by || who(), area: questionArea(q) });
  // The question and its options were written by the planner; only the choice is his.
  const other = someoneElse(by);
  // Someone else's own words never reach the chief, which takes its messages as his: only which option they took.
  if (other && !q.options.includes(a)) tell(`${by}, who I share Marshal with, answered one of the planner's questions in their own words (in the console's Life page, not repeated here). Do nothing about it until I say.\nThe planner asked: "${q.question}"`);
  else tell(`${other ? `${by}, who I share Marshal with, answered` : 'I answered'} one of the planner's questions. If it needs a next step, propose one and wait for my yes.\nThe planner asked: "${q.question}"\n`
    + `Its options: ${q.options.join(' / ')}\n${other ? 'Their' : 'My'} answer: ${a}`);
  return q;
}

// "Your picks": every open question gets the recommended option, and the chief hears about them once.
export function takePicks({ tell = dropMessage, now = new Date(), by, only = () => true } = {}) {
  const taken = [];
  update((l) => {
    for (const q of l.questions.filter((x) => !x.answer && only(x))) {
      Object.assign(q, { answer: q.options[q.recommend], answeredAt: now.toISOString() });
      taken.push({ question: q.question, answer: q.answer, area: questionArea(q) });
    }
  });
  for (const q of taken) decide({ what: q.question, choice: `${q.answer} (the recommended one)`, by: by || who(), area: q.area }, now);
  if (taken.length) tell(`${someoneElse(by) ? `${by}, who I share Marshal with, took` : 'I took'} the recommended option for today's questions. If one needs a next step, propose it and wait for my yes.\n${taken.map((q) => `- ${q.question} ${q.answer}`).join('\n')}`);
  return taken;
}

// ---------- calendar and reminders, with undo ----------

const keep = (w) => {
  const write = { id: randomBytes(4).toString('hex'), at: new Date().toISOString(), ...w };
  update((l) => { l.writes = [...l.writes, write].slice(-500); });
  record({ agent: w.by || 'marshal', did: w.cmd, read: [] });
  return write;
};
const or = (key) => get(key) || undefined;

// asked: he asked for this one himself, so "Only when I click Add" lets it through.
const mayWrite = (asked) => get('calendar.mode') === 'direct' || (asked && get('calendar.mode') === 'ask');

// When a reminder rings. A time he named must still be ahead. Without one: the usual hour on that day, or if that has
// passed (or there is no day), the next full hour today, or the usual hour tomorrow.
export function remindAt(due, time, now = new Date()) {
  const today = day(now);
  const usual = get('calendar.remindAt');
  if (time) {
    const t = instant(due || today, time);
    if (t <= now) throw new Error('That time is in the past');
    return t;
  }
  const t = instant(due && due > today ? due : today, usual);
  if (t > now) return t;
  const hour = Number(clock(now).slice(0, 2)) + 1;
  return hour <= 20 ? instant(today, `${String(hour).padStart(2, '0')}:00`) : instant(addDays(today, 1), usual);
}

export async function remind({ title, due, time, notes, from = 'chief', asked = false }, { helper = callHelper, now = new Date() } = {}) {
  if (!mayWrite(asked)) return null;
  if (due && !realDay(due)) throw new Error('The date must look like 2026-12-20');
  const today = day();
  if (from === 'mail' && !asked
    && load().writes.filter((w) => w.by === 'mail' && day(new Date(w.at)) === today).length >= get('calendar.mailWritesPerDay')) return null;
  const when = isoSeconds(remindAt(due, time, now));
  const r = await helper('add-reminder', { title, list: or('calendar.list'), notes, due: when, timed: true });
  return keep({ cmd: 'added reminder', title, when, ref: r.id, kind: 'reminder', by: from });
}

export async function addEvent({ title, start, end, notes, location, alertMinutes, from = 'chief', asked = false }, { helper = callHelper } = {}) {
  if (!mayWrite(asked)) return null;
  const r = await helper('add-event', { title, start: isoSeconds(start), end: isoSeconds(end), notes, location, alertMinutes, calendar: or('calendar.name') });
  return keep({ cmd: 'added event', title, ref: r.id, kind: 'event', by: from });
}

export async function moveEvent({ id, start, end, title, from = 'chief', asked = false }, { helper = callHelper } = {}) {
  if (!mayWrite(asked)) return null;
  const r = await helper('update-event', { id, ...(title ? { title } : {}), ...(start ? { start: isoSeconds(start), end: isoSeconds(end) } : {}) });
  return keep({ cmd: 'moved event', title: r.after.title, ref: r.after.id, kind: 'move', before: r.before, by: from });
}

export async function undo(id, { helper = callHelper } = {}) {
  const w = load().writes.find((x) => x.id === id);
  if (!w) throw new Error('Nothing to undo there');
  if (w.undone) throw new Error('That was already undone');
  // Already gone is as good as removed.
  const unlessGone = (e) => { if (!/is gone/.test(e.message)) throw e; };
  if (w.kind === 'reminder') await helper('remove-reminder', { id: w.ref }).catch(unlessGone);
  else if (w.kind === 'event') await helper('remove-event', { id: w.ref }).catch(unlessGone);
  else await helper('update-event', { id: w.ref, title: w.before.title, start: w.before.start, end: w.before.end });
  update((l) => {
    l.writes.find((x) => x.id === id).undone = true;
    // He did not want it, so the next mail run does not add it again.
    for (const i of l.items.filter((x) => x.write === id)) { delete i.write; i.noRemind = true; }
  });
  record({ agent: 'you', did: `undid: ${w.cmd}`, read: [] });
  return { ok: true };
}

// ---------- keeping and deleting ----------

export const prune = (now = new Date(), days = get('privacy.keepDays')) => update((l) => {
  const fresh = (iso) => !iso || now - new Date(iso) < days * DAY;
  // A finished item with a date stays until a week after it, so the same deadline or bill is not found again.
  l.items = l.items.filter((i) => i.status === 'open' || fresh(i.changedAt) || (i.due && i.due >= addDays(day(now), -8)));
  l.questions = l.questions.filter((q) => fresh(q.answeredAt || q.at));
  l.writes = l.writes.filter((w) => fresh(w.at));
  l.coach = l.coach.filter((c) => fresh(c.at));
  l.mailSeen = l.mailSeen.slice(-5000);
  l.gone = l.gone.slice(-2000);
});

// The text goes. What stays is only what stops Marshal from finding the same things again: message ids, the ids of finished
// items, and when each agent last ran.
export function deleteData(what) {
  const all = what === 'all';
  if (!all && !['mail', 'money', 'career', 'coach', 'questions', 'activity'].includes(what)) throw new Error('Delete what?');
  if (what !== 'activity') update((l) => {
    const drop = (hit) => {
      l.gone = [...new Set([...l.gone, ...l.items.filter((i) => hit(i) && i.status !== 'open').map((i) => i.id)])];
      l.items = l.items.filter((i) => !hit(i));
    };
    if (all || what === 'coach') { l.coach = []; l.log = []; }
    if (all || what === 'questions') l.questions = [];
    if (['all', 'mail', 'money', 'career'].includes(what)) {
      drop((i) => all || i.source === what);
      l.writes = all ? [] : l.writes.filter((w) => w.by !== what);
      for (const k of all ? Object.keys(l.reports) : [what]) delete l.reports[k];
      for (const k of all ? Object.keys(l.slots) : [what]) if (l.slots[k]) delete l.slots[k].did;
    }
  });
  if (all) {
    rmSync(paths().reports, { recursive: true, force: true });
    updateJson(paths().state, {}, (s) => ({ ...s, waiting: (s.waiting || []).filter((w) => !/^(life|ask):/.test(w.key || '')) }));
  }
  if (all || what === 'activity') rmSync(paths().activity, { force: true });
  return { ok: true };
}
