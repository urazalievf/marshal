import { randomBytes } from 'node:crypto';
import { paths } from './paths.mjs';
import { readJson, writeJson } from './store.mjs';
import { day, addDays, realDay } from './when.mjs';
import { AREA_IDS } from './areas.mjs';

// { id, title, date, lead } once, or { id, title, monthly: 1..28, months: [1, 4], lead } again and again.
export const loadDeadlines = () => readJson(paths().deadlines, []);

export function saveDeadlines(list) {
  const clean = list.slice(0, 500).map((x) => {
    const title = String(x.title || '').trim().slice(0, 200);
    if (!title) throw new Error('A deadline needs a title');
    const lead = Math.min(Math.max(Math.trunc(Number(x.lead) || 0), 0), 120);
    const id = /^[\w-]{1,40}$/.test(x.id || '') ? x.id : randomBytes(4).toString('hex');
    const area = AREA_IDS.includes(x.area) ? { area: x.area } : {};
    if (x.monthly) {
      const monthly = Math.trunc(Number(x.monthly));
      if (!(monthly >= 1 && monthly <= 28)) throw new Error('The day of the month must be 1 to 28');
      const months = (x.months || []).map(Number).filter((m) => m >= 1 && m <= 12);
      return { id, title, monthly, ...(months.length ? { months } : {}), lead, ...area };
    }
    if (!realDay(x.date)) throw new Error(`"${title}" needs a date like 2027-03-15`);
    return { id, title, date: x.date, lead, ...area };
  });
  writeJson(paths().deadlines, clean);
  return clean;
}

// What is inside its lead time today and not done. A repeating item is done per month; a dated one drops 7 days after.
export function dueDeadlines(list, now = new Date(), done = []) {
  const today = day(now);
  // This month and the next five, so the longest lead (120 days) reaches a repeating one in time.
  const months = [today.slice(0, 7)];
  while (months.length < 6) months.push(addDays(`${months.at(-1)}-28`, 5).slice(0, 7));
  return list.flatMap((x) => {
    const dates = x.monthly
      ? months.filter((m) => !x.months || x.months.includes(Number(m.slice(5)))).map((m) => [`${x.id}:${m}`, `${m}-${String(x.monthly).padStart(2, '0')}`])
      : [[x.id, x.date]];
    return dates.filter(([key, date]) => !done.includes(key) && today >= addDays(date, -(x.lead || 0)) && today <= addDays(date, 7))
      .map(([key, date]) => ({ key, title: x.title, due: date, ...(x.area ? { area: x.area } : {}) }));
  }).sort((a, b) => a.due.localeCompare(b.due));
}

// An open item whose deadline he removed or moved. A late one that is still on the list stays.
export const isGhost = (item, list) => !list.some((x) => x.title === item.title && (x.monthly
  ? item.id === `deadline:${x.id}:${item.due?.slice(0, 7)}:${item.due}` && Number(item.due.slice(8)) === x.monthly && (!x.months || x.months.includes(Number(item.due.slice(5, 7))))
  : item.id === `deadline:${x.id}:${x.date}`));
