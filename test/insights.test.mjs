import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-insights-'));
process.env.MARSHAL_TZ = 'America/Chicago';
const I = await import('../lib/insights.mjs');

// Thursday, Dec 17, 2:00 PM CT.
const now = new Date('2026-12-17T20:00:00Z');
const at = (iso) => new Date(iso).toISOString();
const URL = (n) => `https://github.com/someone/website/pull/${n}`;

test('next run: the next listed time on a listed day, in his time zone; off means none', () => {
  const mail = { id: 'mail', enabled: true, times: ['07:15', '12:30', '17:30'], days: [0, 1, 2, 3, 4, 5, 6] };
  assert.equal(I.nextRun(mail, now), '2026-12-17 17:30');
  assert.equal(I.nextRun({ ...mail, times: ['09:00'], days: [1] }, now), '2026-12-21 09:00');
  assert.equal(I.nextRun({ ...mail, enabled: false }, now), null);
  assert.equal(I.nextRun({ ...mail, times: [] }, now), null);
});

test('runs per day: by model, on his calendar days, oldest first, days with none kept', () => {
  const runs = [
    { model: 'opus', startedAt: '2026-12-17T15:00:00Z' }, { model: 'opus', startedAt: '2026-12-17T19:00:00Z' },
    { model: 'fable', startedAt: '2026-12-17T03:00:00Z' }, // 9 PM CT on the 16th
    { model: 'sonnet', startedAt: '2026-12-01T15:00:00Z' }, // too old
  ];
  assert.deepEqual(I.runsByDay(runs, now, 3), [
    { day: '2026-12-15', opus: 0, fable: 0, sonnet: 0, haiku: 0, local: 0 },
    { day: '2026-12-16', opus: 0, fable: 1, sonnet: 0, haiku: 0, local: 0 },
    { day: '2026-12-17', opus: 2, fable: 0, sonnet: 0, haiku: 0, local: 0 },
  ]);
});

test('output tokens per day: summed over every session, in thousands', () => {
  const cache = {
    a: { days: { '2026-12-16': { opus: { input: 9, output: 4_400 } }, '2026-12-17': { fable: { input: 1, output: 1_000 } } } },
    b: { days: { '2026-12-16': { opus: { input: 9, output: 600 }, other: { output: 50 } } } },
  };
  assert.deepEqual(I.tokensByDay(cache, now, 2), [
    { day: '2026-12-16', opus: 5, fable: 0, sonnet: 0, haiku: 0, local: 0 },
    { day: '2026-12-17', opus: 0, fable: 1, sonnet: 0, haiku: 0, local: 0 },
  ]);
});

test('the pipeline in steps: how many PRs at each, red ones counted, merged ones only from today', () => {
  const pipelines = [
    { pr: URL(1), project: 'website', number: 1, title: 'A', stage: 'reviewing' },
    { pr: URL(2), project: 'website', number: 2, title: 'B', stage: 'review-due' },
    { pr: URL(3), project: 'website', number: 3, title: 'C', stage: 'fixing' },
    { pr: URL(4), project: 'website', number: 4, title: 'D', stage: 'ready' },
    { pr: URL(5), project: 'website', number: 5, title: 'E', stage: 'waiting', checks: 'local' },
    { pr: URL(6), project: 'website', number: 6, title: 'F', stage: 'waiting', checks: 'pass' },
    { pr: URL(7), project: 'website', number: 7, title: 'G', stage: 'merged', mergedAt: at('2026-12-17T16:00:00Z') },
    { pr: URL(8), project: 'website', number: 8, title: 'H', stage: 'merged', mergedAt: at('2026-12-16T16:00:00Z') },
    { pr: URL(9), project: 'website', number: 9, title: 'I', stage: 'needs', reason: 'CI fails after the review' },
    { pr: URL(10), project: 'website', number: 10, title: 'J', stage: 'dropped' },
  ];
  const runs = [{ id: 'r1', project: 'website', kind: 'build', status: 'running', instruction: 'Add a footer' },
    { id: 'r2', project: 'website', kind: 'build', status: 'done', instruction: 'Old' }];
  const failures = [{ state: 'open', project: 'website', url: 'https://github.com/someone/website/actions/runs/1', pr: { number: 7, title: 'G' } },
    { state: 'settled', project: 'website' }];
  const flow = I.pipelineFlow({ pipelines, runs, failures, now });
  const count = Object.fromEntries(flow.map((s) => [s.id, s.count]));
  assert.deepEqual(count, { build: 1, review: 2, fix: 1, ci: 1, merge: 2, merged: 1, after: 1, needs: 1 });
  assert.equal(flow.find((s) => s.id === 'merge').red, 1);
  assert.deepEqual(flow.find((s) => s.id === 'review').items.map((x) => x.number), [1, 2]);
  assert.equal(flow.find((s) => s.id === 'build').items[0].title, 'Add a footer');
  assert.deepEqual(flow.map((s) => s.id), ['build', 'review', 'fix', 'ci', 'merge', 'merged', 'after', 'needs']);
});

test('how each project is going: merged per week, hours to merge, review rounds and how CI passed', () => {
  const projects = [{ id: 'website', name: 'Website', kind: 'code', repo: 'someone/website', active: true },
    { id: 'notes', name: 'Notes', kind: 'notes', active: true }];
  const merged = (n, created, mergedAt, round, checks) => ({ pr: URL(n), project: 'website', stage: 'merged', createdAt: created, mergedAt, round, checks });
  const pipelines = [
    merged(1, '2026-12-17T10:00:00Z', '2026-12-17T12:00:00Z', 1, 'pass'), // 2 h, this week
    merged(2, '2026-12-16T10:00:00Z', '2026-12-16T16:00:00Z', 2, 'local'), // 6 h, this week
    merged(3, '2026-12-05T10:00:00Z', '2026-12-06T10:00:00Z', 3, 'none'), // 24 h, last week
    { pr: URL(4), project: 'website', stage: 'waiting', createdAt: '2026-12-17T10:00:00Z' },
  ];
  const [site, ...rest] = I.projectStats({ pipelines, projects, now });
  assert.equal(rest.length, 0);
  assert.equal(site.id, 'website');
  assert.equal(site.perWeek.length, 8);
  assert.deepEqual(site.perWeek.slice(-3), [0, 1, 2]);
  assert.equal(site.hoursToMerge, 6);
  assert.equal(site.rounds, 2);
  assert.deepEqual(site.ci, { github: 1, here: 1, none: 1 });
  assert.equal(site.open, 1);
});

test('his evenings as series: the five scores, mood, energy and sleep, a gap where nothing was logged', () => {
  const log = [{ day: '2026-12-15', w: 1, d: 1, t: 0, m: 1, s: 0, mood: 4, energy: 3, sleep: 7 },
    { day: '2026-12-17', w: 0, d: 1, mood: 2 }];
  assert.deepEqual(I.lifeSeries(log, now, 3), [
    { day: '2026-12-15', w: 1, d: 1, t: 0, m: 1, s: 0, mood: 4, energy: 3, sleep: 7 },
    { day: '2026-12-16', w: null, d: null, t: null, m: null, s: null, mood: null, energy: null, sleep: null },
    { day: '2026-12-17', w: 0, d: 1, t: null, m: null, s: null, mood: 2, energy: null, sleep: null },
  ]);
});

test('one number a day for the trends: merged into today, 60 days kept, nothing written for unknowns', () => {
  let h = I.recordDay({}, now, { ciProjected: 800, netWorth: null });
  h = I.recordDay(h, now, { netWorth: 1000, spent: 50 });
  h = I.recordDay({ days: { ...h.days, '2026-09-01': { ciProjected: 1 } } }, now, {});
  assert.deepEqual(h.days, { '2026-12-17': { ciProjected: 800, netWorth: 1000, spent: 50 } });
  assert.deepEqual(I.historySeries(h, now, 2, 'netWorth'), [{ day: '2026-12-16', value: null }, { day: '2026-12-17', value: 1000 }]);
});

test('who works for whom: you, the chief, then work, life and what runs on its own', () => {
  const projects = [
    { id: 'shop', name: 'Shop', kind: 'code', repo: 'someone/shop', active: false },
    { id: 'blog', name: 'Blog', kind: 'code', repo: 'someone/blog', active: true },
    { id: 'website', name: 'Website', kind: 'code', repo: 'someone/website', active: true, autoMerge: true },
    { id: 'notes', name: 'Notes', kind: 'notes', active: true }];
  const runs = [
    { id: 'r1', project: 'website', kind: 'build', model: 'opus', status: 'running', startedAt: '2026-12-17T19:30:00Z', instruction: 'Add a footer' },
    { id: 'r2', project: 'website', kind: 'review', model: 'fable', status: 'done', startedAt: '2026-12-16T19:30:00Z', endedAt: '2026-12-16T19:40:00Z' }];
  const pipelines = [{ pr: URL(1), project: 'website', stage: 'waiting', checks: 'pass' }, { pr: URL(2), project: 'website', stage: 'reviewing' }];
  const agents = [
    { id: 'mail', name: 'Mail', enabled: true, tier: 'haiku', job: 'Reads new mail.', times: ['07:15', '17:30'], days: [0, 1, 2, 3, 4, 5, 6] },
    { id: 'career', name: 'Career', enabled: false, tier: 'sonnet', job: 'Career.', times: ['08:00'], days: [1] },
    { id: 'deadlines', name: 'Deadlines', enabled: true, tier: 'none', job: 'Dates.', times: ['06:00'], days: [0, 1, 2, 3, 4, 5, 6] }];
  const org = I.orgChart({ owner: 'Sam', projects, runs, pipelines, agents, slots: { mail: { slot: '2026-12-17 07:15' } },
    chief: { up: true }, models: { build: 'opus', review: 'fable', plan: 'fable' }, planAt: '06:30', checkedAt: '2026-12-17T19:58:00Z',
    watching: 3, failures: 1, now });
  assert.equal(org.you, 'Sam');
  assert.deepEqual([org.chief.model, org.chief.state], ['opus', 'running']);
  assert.deepEqual(org.branches.map((b) => b.id), ['work', 'life', 'own']);
  const [work, life, own] = org.branches;
  // Busy projects first, then quiet ones, then parked ones.
  assert.deepEqual(work.nodes.map((n) => n.id), ['plan', 'project:website', 'project:blog', 'project:shop']);
  assert.equal(work.nodes[0].next, '2026-12-18 06:30');
  const site = work.nodes[1];
  assert.equal(site.state, 'running');
  assert.deepEqual(site.running, [{ kind: 'build', model: 'opus', minutes: 30, what: 'Add a footer' }]);
  assert.deepEqual(site.prs, { review: 1, fix: 0, merge: 1, red: 0 });
  assert.equal(site.week, 2);
  assert.deepEqual(site.flags, ['auto-merge']);
  assert.equal(work.nodes[3].state, 'parked');
  assert.deepEqual(life.nodes.map((n) => [n.id, n.model, n.state, n.last, n.next]), [
    ['agent:mail', 'haiku', 'idle', '2026-12-17 07:15', '2026-12-17 17:30'],
    ['agent:career', 'sonnet', 'off', null, null],
    ['agent:deadlines', null, 'idle', null, '2026-12-18 06:00']]);
  assert.deepEqual(own.nodes.map((n) => n.id), ['tick', 'ci', 'update']);
  assert.equal(own.nodes[0].next, '2026-12-17T20:03:00.000Z');
  assert.match(own.nodes[1].sub, /3 merges watched, 1 failed/);
  assert.equal(I.orgChart({ owner: '', projects: [], runs: [], pipelines: [], agents: [], slots: {}, chief: { up: false }, models: {}, now }).chief.state, 'off');
});
