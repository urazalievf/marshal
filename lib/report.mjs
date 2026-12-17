import { join } from 'node:path';
import { paths } from './paths.mjs';
import { ours } from './legacy.mjs';
import { readJson, updateJson } from './store.mjs';
import { zoneDay } from './dispatch.mjs';
import { findProject } from './registry.mjs';
import { entryLine } from './notify.mjs';
import { oneLine, size } from './short.mjs';
import { tz } from './when.mjs';

export const CONSOLE_URL = 'http://localhost:4100';
const QUIET_KINDS = new Set(['check', 'fix']);

const zoneClock = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit',
  minute: '2-digit', hourCycle: 'h23' }).format(d);
const dayLabel = (d) => new Intl.DateTimeFormat('en-US', { timeZone: tz(), month: 'short', day: 'numeric' }).format(d);

// The evening report goes out once a local day, from eveningAt (default 18:00).
export function eveningDue(now, state, cfg) {
  if (state.eveningDay === zoneDay(now)) return false;
  return zoneClock(now) >= (cfg.eveningAt || '18:00');
}

// What happened and what is left for him: one line each, four a part, the rest as a number.
export function eveningReport({ runs, entries, waiting, projects, now, due = [], picked = [] }) {
  const day = zoneDay(now);
  const today = (iso) => Boolean(iso) && zoneDay(new Date(iso)) === day;
  const name = (id) => findProject(projects, id)?.name || id;
  // A build in a repo that ended without a pull request found nothing to build.
  const empty = (r) => r.kind === 'build' && !r.prUrl && findProject(projects, r.project)?.kind === 'code';
  const merged = entries.filter((e) => e.stage === 'merged' && today(e.mergedAt));
  const done = [
    ...merged.map((e) => ({ text: `${name(e.project)}: ${oneLine(e.title || `#${e.number}`, size(70))}${ours(e.mergedBy) ? ' (merged)' : ''}`, url: e.pr })),
    ...runs.filter((r) => r.status === 'done' && !r.nothing && !empty(r) && !QUIET_KINDS.has(r.kind) && today(r.endedAt) && !merged.some((e) => e.pr === r.prUrl))
      .map((r) => ({ text: `${name(r.project)}: ${r.headline || oneLine(r.summary || r.instruction, size(70))}`, url: r.prUrl || null })),
  ];
  const of = (test) => waiting.filter((w) => test(w.key || '', w)).map((w) => ({ text: w.text, url: w.url }));
  const ready = of((k) => k.startsWith('merge:'));
  const needs = of((k, w) => !w.batch && !/^(plan|life):/.test(k));
  const held = of((k) => k.startsWith('hold:'));
  const working = runs.filter((r) => r.status === 'running').length;
  const part = (title, list, show = 4) => (list.length
    ? [`${title}\n${list.slice(0, show).map((x) => `• ${entryLine(x, 90)}`).join('\n')}${list.length > show ? `\nand ${list.length - show} more` : ''}`] : []);
  const text = [`Evening, ${dayLabel(now)}`,
    ...part(`${needs.length} for you`, needs),
    ...part('Due soon', due),
    ...part(`${ready.length} ready to merge: say "merge all"`, ready, 3),
    ...part('I picked for you', picked.map((s) => ({ text: `${s.ask} ${s.answer}`, url: s.url }))),
    ...part(`${done.length} done`, done),
    ...(held.length ? [`${held.length} on hold, see the console`] : []),
    ...(working ? [`${working} agent${working === 1 ? '' : 's'} still working`] : []),
    ...(needs.length || due.length || ready.length || done.length || held.length || working ? [] : ['Quiet day. Nothing for you.']),
  ].join('\n\n');
  return { text, sections: { done, due, ready, needs, held, working } };
}

const reportFile = (day) => join(paths().reports, `${day}.json`);

export function saveReport(day, report) {
  updateJson(reportFile(day), [], (list) => [...list, report].slice(-20));
}

export const loadReports = (day) => readJson(reportFile(day), []);
