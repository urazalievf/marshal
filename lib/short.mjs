import { get } from './settings.mjs';

// Everything the owner reads goes through here: one line, plain words, a limit. The long version stays one click away.

const GROW = { short: 1, normal: 1.7, full: 3 };
// A length limit, stretched by the detail setting.
export const size = (n) => Math.round(n * (GROW[get('detail')] || 1));

// Where each sentence ends; "e.g." and the like do not end one.
const ends = (t) => [...t.matchAll(/[.!?](?=\s+[A-Z0-9"'])/g)].map((m) => m.index + 1)
  .filter((i) => !/(?:^|[\s(])(?:e\.g|i\.e|vs|etc|approx|no|nr|st|dr|mr|mrs|ms|inc|co|u\.s)\.$/i.test(t.slice(0, i)));

// Cut at the end of a sentence, or else at a word, so nothing stops mid-word.
export function fit(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const head = t.slice(0, n);
  const stop = ends(t).filter((i) => i <= n).at(-1);
  if (stop > n / 2) return head.slice(0, stop);
  const space = head.lastIndexOf(' ', n - 2);
  return `${head.slice(0, space > n / 2 ? space : n - 1).replace(/(?:[\s,;:(]|\b(?:e\.g|i\.e|vs)\.)+$/, '')}…`;
}

const GH = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/(\d+)\S*?(?=[).,;:]*(?:\s|$))/g;
// A place in the code says nothing to him; the name of a file can be what the question is about, so only its folders go.
const PLACE = /(?:[\w@.-]+\/)*[\w.-]+\.[a-z]{1,6}:\d+(?:-\d+)?/g;
const FOLDERS = /(?:[\w@.-]+\/)+(?=[\w.-]+\.[a-z]{1,6}(?![\w/]))/g;

// One plain line out of whatever an agent wrote: no links, no places in the code, the first sentence.
export function oneLine(text, n = 90) {
  const t = String(text || '')
    .replace(/\[([^\]]+)\]\(https?:[^)]*\)/g, '$1')
    .replace(/[`*]+/g, '')
    .replace(/\(\s*https?:[^)]*\)/g, '')
    .replace(GH, '#$1')
    .replace(/https?:\/\/(?:www\.)?([^\s/),]+)[^\s),]*/g, '$1')
    .replace(PLACE, '')
    .replace(FOLDERS, '')
    .replace(/\([^()]*(?<!\d):\d+[^()]*\)(?=\s*[:,.]|\s*$)/g, '')
    .replace(/\(\s*[,;]?\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*:){2,}/g, ':')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
  const first = ends(t).find((i) => i > 12);
  return fit(first ? t.slice(0, first) : t, n);
}

// ---------- links inside a text: [words](url), turned into what each reader can show ----------

const LINK = /\[([^\]\n]*)\]\((https?:\/\/[^\s()]+)\)/g;
const safeUrl = (u) => (/^https?:\/\/[^\s]+$/i.test(u || '') ? u.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/"/g, '%22') : null);
export function link(words, url) {
  const t = String(words || '').replace(/[[\]]/g, '');
  const u = safeUrl(url);
  return u ? `[${t}](${u})` : t;
}
export const toPlain = (text) => String(text).replace(LINK, '$1');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function toHtml(text) {
  let out = '';
  let at = 0;
  for (const m of String(text).matchAll(LINK)) {
    out += `${esc(text.slice(at, m.index))}<a href="${esc(m[2])}">${esc(m[1])}</a>`;
    at = m.index + m[0].length;
  }
  return out + esc(String(text).slice(at));
}

// Telegram refuses a message over 4096 characters, so a long one goes out in parts, split between lines.
export function chunks(text, max = 3500) {
  const out = [];
  let cur = null;
  const push = (l) => { if (cur !== null && cur.length + 1 + l.length <= max) cur += `\n${l}`; else { if (cur !== null) out.push(cur); cur = l; } };
  for (const l of String(text).split('\n')) {
    for (let i = 0; i === 0 || i < l.length; i += max) push(l.slice(i, i + max));
  }
  if (cur !== null) out.push(cur);
  return out;
}
