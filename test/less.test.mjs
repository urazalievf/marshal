import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-less-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const S = await import('../lib/short.mjs');
const N = await import('../lib/notify.mjs');
const A = await import('../lib/asks.mjs');
const R = await import('../lib/report.mjs');
const T = await import('../lib/tick.mjs');
const P = await import('../lib/pipeline.mjs');
const Plan = await import('../lib/plan.mjs');
const G = await import('../lib/github.mjs');
const Settings = await import('../lib/settings.mjs');
const { writeJson, readJson } = await import('../lib/store.mjs');
const { paths } = await import('../lib/paths.mjs');

const now = new Date('2026-12-17T18:00:00Z'); // noon CT
const projects = [{ id: 'shop', name: 'Shop', kind: 'code', repo: 'me/app', active: true, autopilot: true },
  { id: 'site', name: 'Website', kind: 'code', repo: 'me/site', active: true, autoMerge: true }];

// ---------- one line, plain words ----------

test('oneLine: no links, no file and line numbers, the first sentence, within the limit', () => {
  const t = S.oneLine('168 #70: Review still finds problems: Sources/HoursCore/HoursSheet.swift:105 (with :519-524): the default week is a week too early. Then more text.', 90);
  assert.ok(t.length <= 90, t);
  assert.doesNotMatch(t, /swift|:105|:519/);
  assert.equal(S.oneLine('Read the page (https://github.com/me/app/issues/9) first. And then the rest of it.', 90), 'Read the page first.');
  assert.equal(S.oneLine('See https://github.com/me/app/pull/809 for it', 90), 'See #809 for it');
  assert.equal(S.oneLine('', 90), '');
  assert.equal(S.oneLine('Answer https://github.com/me/app/issues/61: sell it at all?', 90), 'Answer #61: sell it at all?');
});

test('oneLine keeps versions, times and prices whole', () => {
  assert.equal(S.oneLine('Ship 1.2.3 at 3:22 PM CT for $4.50', 90), 'Ship 1.2.3 at 3:22 PM CT for $4.50');
});

test('links: one text, made into HTML for the phone and plain words for a banner; nothing else becomes HTML', () => {
  const t = `Merge ${S.link('Shop #8 [x]', 'https://github.com/me/app/pull/8?a=1&b="2')} & <b>rest</b>`;
  assert.equal(S.toPlain(t), 'Merge Shop #8 x & <b>rest</b>');
  assert.match(S.toHtml(t), /^Merge <a href="https:\/\/github\.com\/me\/app\/pull\/8\?a=1&amp;b=%222">Shop #8 x<\/a> &amp; &lt;b&gt;rest&lt;\/b&gt;$/);
  assert.equal(S.link('x', 'javascript:alert(1)'), 'x');
  assert.equal(S.link('x', null), 'x');
});

test('a message over Telegram\'s limit is split at line ends, nothing lost', () => {
  const text = Array.from({ length: 300 }, (_, i) => `line ${i} ${'x'.repeat(30)}`).join('\n');
  const parts = S.chunks(text, 4000);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
  assert.equal(parts.join('\n'), text);
  assert.ok(S.chunks('y'.repeat(9000), 4000).every((p) => p.length <= 4000));
});

test('Telegram: a long text goes out in parts, and one it cannot read as HTML goes out plain', async () => {
  const sent = [];
  const post = async (body) => { sent.push(body); return !(body.parse_mode && sent.length === 1); };
  const ok = await N.sendTelegram(`a ${S.link('b', 'https://x.com')}\n${'z'.repeat(60)}\n`.repeat(100), post);
  assert.equal(ok, true);
  assert.equal(sent[1].parse_mode, undefined);
  assert.doesNotMatch(sent[1].text, /<a|\]\(/);
  assert.ok(sent.every((b) => b.text.length <= 4096));
});

test('the detail setting makes every limit bigger', () => {
  assert.equal(S.size(100), 100);
  Settings.set('detail', 'full');
  assert.equal(S.size(100), 300);
  Settings.set('detail', 'short');
});

// ---------- what agents ask for ----------

test('asks: the new shape is kept, an old sentence becomes one line with the rest behind it', () => {
  const [a, b] = A.normalizeAsks([
    { ask: 'Keep the Inkwell card on the Projects page?', kind: 'decide', options: ['Remove it', 'Keep it'], recommend: 0, undoable: true, url: 'https://github.com/me/site/issues/99', more: 'Why it matters' },
    'Decide whether the gift card page may show a checked mark (the shop\'s own page states no extra fee), see https://github.com/me/app/pull/809 and the long story that follows here.']);
  assert.deepEqual([a.kind, a.options, a.recommend, a.undoable, a.url], ['decide', ['Remove it', 'Keep it'], 0, true, 'https://github.com/me/site/issues/99']);
  assert.equal(b.kind, 'decide');
  assert.ok(b.ask.length <= 100 && b.more.includes('long story'));
  assert.equal(b.url, 'https://github.com/me/app/pull/809');
  assert.deepEqual(A.normalizeAsks('junk'), []);
  assert.equal(A.normalizeAsks([{ ask: 'x', url: 'javascript:1' }, { nope: 1 }]).length, 1);
  assert.equal(A.normalizeAsks([{ ask: 'x', url: 'javascript:1' }])[0].url, null);
});

const run = (o) => ({ id: 'r1', project: 'shop', kind: 'build', instruction: 'do it', status: 'done', startedAt: '2026-12-17T15:00:00Z', endedAt: '2026-12-17T16:00:00Z', ...o });
const wait = (o) => T.computeWaiting({ openPrs: [], runs: [], inboxLeft: [], alerts: [], now, projects, ...o });

test('a dismissed ask stays gone when a later run says it again in other words; an answered one comes back only if raised again', () => {
  const asks = (t) => A.normalizeAsks([t]);
  const settled = [{ project: 'shop', ask: 'Decide whether the gift card page gets a checked mark', at: '2026-12-17T16:30:00Z', how: 'dismissed' }];
  const later = run({ id: 'r2', endedAt: '2026-12-17T17:00:00Z', waitingOn: asks('Decide whether the gift card page may get a checked mark now') });
  assert.equal(wait({ runs: [later], settled }).length, 0);
  assert.equal(wait({ runs: [later], settled: [{ ...settled[0], how: 'answered' }] }).length, 1);
  assert.equal(wait({ runs: [{ ...later, endedAt: '2026-12-17T16:00:00Z' }], settled: [{ ...settled[0], how: 'answered' }] }).length, 0);
  assert.equal(wait({ runs: [{ ...later, project: 'site' }], settled }).length, 1);
});

test('answers start one follow-up run per project, once everything that run asked to decide is answered', () => {
  const r = run({ waitingOn: A.normalizeAsks([{ ask: 'One?', kind: 'decide', options: ['a', 'b'], recommend: 0 }, { ask: 'Two entirely different thing?', kind: 'decide', options: ['c', 'd'], recommend: 1 }]) });
  writeJson(paths().runs, [r]);
  A.settle('run:r1:0', { how: 'answered', answer: 'a' }, now);
  assert.equal(A.dueAnswers([r], now).length, 0);
  A.settle('run:r1:1', { how: 'answered', answer: 'd' }, now);
  const [due] = A.dueAnswers([r], now);
  assert.equal(due.project, 'shop');
  assert.match(A.answerInstruction(due.list), /One\?.*\n?.*a[\s\S]*Two entirely/);
  A.markSent(due.list);
  assert.equal(A.dueAnswers([r], now).length, 0);
  assert.throws(() => A.settle('run:nope:0', { how: 'answered', answer: 'a' }), /gone/);
  assert.throws(() => A.settle('run:r1:0', { how: 'answered', answer: ' ' }), /answer/i);
});

test('an unanswered question holds the others back for 15 minutes at most', () => {
  const r = run({ id: 'r5', waitingOn: A.normalizeAsks([{ ask: 'Alpha question?', kind: 'decide', options: ['a', 'b'], recommend: 0 }, { ask: 'Beta other matter?', kind: 'decide', options: ['c', 'd'], recommend: 1 }]) });
  writeJson(paths().runs, [r]);
  A.settle('run:r5:0', { how: 'answered', answer: 'a' }, now);
  assert.equal(A.dueAnswers([r], now).length, 0);
  assert.equal(A.dueAnswers([r], new Date(+now + 16 * 60_000)).length, 1);
});

test('Marshal takes its own pick after a day only when that is on, and only where it can be undone', () => {
  const old = run({ id: 'r6', endedAt: '2026-12-16T12:00:00Z', waitingOn: A.normalizeAsks([
    { ask: 'Blue or green button?', kind: 'decide', options: ['blue', 'green'], recommend: 1, undoable: true },
    { ask: 'Spend on the API?', kind: 'decide', options: ['yes', 'no'], recommend: 0, undoable: false }]) });
  writeJson(paths().runs, [old]);
  assert.equal(A.pickForHim([old], now).length, 0);
  Settings.set('asks.auto', true);
  const picked = A.pickForHim([old], now);
  assert.deepEqual(picked.map((x) => [x.ask, x.answer, x.auto]), [['Blue or green button?', 'green', true]]);
  Settings.set('asks.auto', false);
});

// ---------- the waiting list ----------

test('every item is one short line, with the long version behind it', () => {
  const long = 'Sources/HoursCore/HoursSheet.swift:105 (with :519-524): the default week is a week too early when the weeks start on Monday and so on and on.';
  const list = wait({ pipelines: [{ pr: 'https://github.com/me/app/pull/7', project: 'shop', number: 7, title: 'Sheet import', stage: 'needs', round: 3, reason: 'Review still finds problems after 3 rounds', findings: [long, long], createdAt: now.toISOString() },
    { pr: 'https://github.com/me/app/pull/8', project: 'shop', number: 8, title: 'Fix the login colour', stage: 'waiting', round: 1, checks: 'pass', safe: 'Safe: docs only. '.repeat(20), createdAt: now.toISOString() }],
  runs: [run({ status: 'failed', summary: 'word '.repeat(80) })] });
  assert.equal(list.length, 3);
  for (const w of list) assert.ok(w.text.length <= 110, w.text);
  assert.doesNotMatch(list.map((w) => w.text).join(), /swift/);
  assert.match(list[0].more, /swift:105/);
  assert.match(list.find((w) => w.key.startsWith('merge:')).text, /Shop #8: Fix the login colour/);
});

test('a PR whose run is still going is not his yet', () => {
  const pr = { repo: 'me/app', number: 820, title: 't', url: 'https://github.com/me/app/pull/820', draft: false, checks: 'pending', createdAt: '2026-12-17T17:00:00Z' };
  const going = run({ status: 'running', endedAt: null });
  assert.equal(wait({ openPrs: [pr], runs: [going] }).length, 0);
  const mine = wait({ openPrs: [{ ...pr, createdAt: '2026-12-17T10:00:00Z' }], runs: [going] });
  assert.equal(mine.length, 1);
  assert.equal(mine[0].batch, true);
  assert.match(mine[0].text, /Shop #820/);
});

// ---------- fewer pings ----------

test('only urgent things ping at once; the rest goes out together at the digest time', () => {
  const w = [{ key: 'a', text: 'a', urgent: true }, { key: 'b', text: 'b' }, { key: 'c', text: 'c', batch: true }];
  const at = (iso, state = {}) => T.duePings(w, { notified: [], ...state }, new Date(iso));
  assert.deepEqual(at('2026-12-17T15:00:00Z').keys, ['a']);
  assert.deepEqual(at('2026-12-17T19:05:00Z'), { keys: ['a', 'b'], digest: true });
  assert.deepEqual(at('2026-12-17T19:05:00Z', { digestDay: '2026-12-17' }).keys, ['a']);
  assert.deepEqual(at('2026-12-17T19:05:00Z', { notified: ['a', 'b'] }).keys, []);
  Settings.set('notify.mode', 'now');
  assert.deepEqual(at('2026-12-17T15:00:00Z').keys, ['a', 'b']);
  Settings.set('notify.mode', 'digest');
});

test('a ping is short: one line each, five at most', () => {
  const items = Array.from({ length: 9 }, (_, i) => ({ text: `Thing ${i} ${'word '.repeat(60)}`, url: 'https://github.com/me/app/pull/1' }));
  const t = N.formatMessage(items, 'https://claude.ai/artifact/x');
  assert.ok(S.toPlain(t).split('\n').length <= 8);
  assert.ok(S.toPlain(t).length < 700, String(S.toPlain(t).length));
  assert.match(t, /4 more/);
  assert.equal(S.toPlain(N.formatMessage([{ text: 'Sign in', url: null }])), 'Marshal: Sign in');
});

// ---------- reports ----------

test('evening report: short lines, nothing-to-build runs left out, always under one Telegram message', () => {
  const runs = [...Array.from({ length: 12 }, (_, i) => run({ id: `d${i}`, summary: `Long summary ${i}. ${'Detail '.repeat(90)}`, prUrl: `https://github.com/me/app/pull/${i}` })),
    run({ id: 'n1', summary: 'No PR: nothing to build.', status: 'done', nothing: true }), run({ id: 'x', status: 'running', endedAt: null, instruction: 'word '.repeat(200) })];
  const waiting = [...Array.from({ length: 10 }, (_, i) => ({ key: `run:${i}:0`, text: `Ask ${i}`, url: null })), { key: 'merge:u', text: 'Shop #8: t', url: 'https://github.com/me/app/pull/8', batch: true }];
  const { text } = R.eveningReport({ runs, entries: [], waiting, projects, now });
  const plain = S.toPlain(text);
  assert.ok(plain.length < 1300, String(plain.length));
  assert.ok(plain.split('\n').length <= 24, plain);
  assert.doesNotMatch(plain, /nothing to build|detail detail/i);
  assert.match(plain, /12 done/i);
  assert.match(plain, /1 agent still working/);
});

test('morning plan: one line a task', () => {
  const plan = { day: '2026-12-17', summary: 'x'.repeat(500), tasks: [{ n: 1, name: 'Shop', kind: 'build', title: 'Fix '.repeat(40), status: 'proposed' }] };
  const t = Plan.planMessage(plan);
  assert.ok(t.length < 300, t);
  assert.match(t, /go/);
});

// ---------- the pipeline does more by itself ----------

test('GitHub is asked when a PR was opened, so Marshal knows its own PRs and can merge them', () => {
  assert.match(G.PR_VIEW_FIELDS, /\bcreatedAt\b/);
  assert.match(G.PR_LIST_FIELDS, /\bcreatedAt\b/);
});

const entry = (o) => ({ pr: 'https://github.com/me/site/pull/100', repo: 'me/site', number: 100, project: 'site', title: 't', branch: 'b', task: 'x', buildRun: 'r1', runStartedAt: '2026-12-17T15:00:00Z',
  createdAt: '2026-12-17T16:00:00Z', updatedAt: '2026-12-17T16:00:00Z', reviewedSha: 'abc', ...o });
const step = (e, o = {}) => {
  const calls = [];
  const deps = { dispatch: (p, kind, instruction, opts) => { calls.push({ kind, instruction, opts }); return { id: `n${calls.length}`, status: 'running' }; },
    prView: () => ({ state: 'OPEN', headRefOid: 'abc', headRefName: 'b', title: 't', mergeable: 'MERGEABLE', isDraft: false, createdAt: '2026-12-17T15:30:00Z' }),
    mergePr: () => ({ ok: true, method: 'merge' }), log: () => {}, ...o.deps };
  const r = P.pipelineStep({ entries: [e], runs: o.runs || [], openPrs: [{ url: e.pr, title: 't', branch: 'b', head: 'abc', checks: 'pass' }], projects, cfg: {},
    models: { maxParallelRuns: 4, weeklyRunCaps: {}, kinds: { check: 'fable', fix: 'opus' }, models: { opus: 'opus', fable: 'fable' } }, weekRuns: {}, now, since: '2026-12-01T00:00:00Z', deps });
  return { e: r.entries[0], merged: r.merged, calls };
};

test('a PR judged "not Marshal\'s" by the old check is looked at again and merged', () => {
  const runs = [{ id: 'c1', project: 'site', kind: 'check', status: 'done', verdict: 'pass', startedAt: '2026-12-17T15:40:00Z', endedAt: '2026-12-17T16:00:00Z' }];
  const r = step(entry({ stage: 'waiting', round: 1, ownPr: false, reviewRun: 'c1', note: 'Marshal did not open this PR, so it waits for you' }), { runs });
  assert.equal(r.e.stage, 'merged');
  const before = step(entry({ stage: 'waiting', round: 1, ownPr: false, reviewRun: 'c1' }), { runs, deps: { prView: () => ({ state: 'OPEN', headRefOid: 'abc', mergeable: 'MERGEABLE', createdAt: '2026-12-17T10:00:00Z' }) } });
  assert.equal(before.e.stage, 'waiting');
});

test('findings go round again up to the limit in Settings, and a PR stuck at the old limit goes on by itself', () => {
  const stuck = entry({ stage: 'needs', round: 2, reason: 'Review still finds problems after 2 rounds', findings: ['a.js:1 wrong'] });
  const r = step(stuck);
  assert.equal(r.e.stage, 'fixing');
  assert.equal(step({ ...stuck, round: 3, reason: 'Review still finds problems after 3 rounds' }).e.stage, 'needs');
  assert.equal(step({ ...stuck, acked: true }).e.stage, 'needs');
});

test('a second look only checks the fixes, and small points do not hold a PR up', () => {
  const t = P.checkInstruction(entry({ round: 2, findings: ['x'] }));
  assert.match(t, /only/i);
  assert.match(P.checkInstruction(entry({ round: 1 })), /minor/i);
});

// ---------- autopilot and plan bookkeeping ----------

test('a started task becomes done once its run is', () => {
  writeJson(join(paths().plans, '2026-12-17.json'), { day: '2026-12-17', tasks: [{ n: 1, status: 'started', runId: 'r1' }, { n: 2, status: 'started', runId: 'zz' }, { n: 3, status: 'proposed' }] });
  Plan.settlePlan('2026-12-17', [run({ prUrl: 'https://github.com/me/app/pull/1' }), run({ id: 'zz', status: 'running' })]);
  const t = Plan.loadPlan('2026-12-17').tasks;
  assert.deepEqual(t.map((x) => x.status), ['done', 'started', 'proposed']);
  assert.equal(t[0].prUrl, 'https://github.com/me/app/pull/1');
});

test('with "start the plan alone" on, build tasks start without a question and open no issue', () => {
  writeJson(join(paths().plans, '2026-12-17.json'), { day: '2026-12-17', tasks: [{ n: 1, project: 'website', kind: 'build', title: 'a', instruction: 'b', status: 'proposed' }, { n: 2, project: 'website', kind: 'design', title: 'c', instruction: 'd', status: 'proposed' }] });
  const r = Plan.autoApprove('2026-12-17', { projects: [{ id: 'website', name: 'Website', kind: 'code', repo: 'me/site', active: true }] });
  assert.deepEqual(r, []);
  Settings.set('plan.auto', true);
  assert.deepEqual(Plan.autoApprove('2026-12-17', { projects: [{ id: 'website', name: 'Website', kind: 'code', repo: 'me/site', active: true }] }), [1]);
  const t = Plan.loadPlan('2026-12-17').tasks;
  assert.deepEqual(t.map((x) => [x.status, x.issueUrl]), [['queued', undefined], ['proposed', undefined]]);
  Settings.set('plan.auto', false);
});

test('merge conflicts are fixed by an agent while rounds are left', () => {
  const view = { prView: () => ({ state: 'OPEN', headRefOid: 'abc', mergeable: 'CONFLICTING', createdAt: '2026-12-17T15:30:00Z' }) };
  const r = step(entry({ stage: 'waiting', round: 1, ownPr: true, ownKnown: true }), { deps: view });
  assert.equal(r.e.stage, 'fixing');
  assert.match(r.calls[0].instruction, /conflict/i);
  assert.equal(step(entry({ stage: 'waiting', round: 3, ownPr: true, ownKnown: true }), { deps: view }).e.stage, 'needs');
});

test('"one more round" sends a stopped PR back to the agents', () => {
  const e = entry({ stage: 'needs', round: 3, reason: 'Review still finds problems after 3 rounds', findings: ['x'] });
  assert.deepEqual((({ stage, round, reason }) => [stage, round, reason])(P.oneMoreRound(e, now)), ['fix-due', 2, null]);
  assert.equal(P.oneMoreRound(entry({ stage: 'needs', round: 1, reason: 'The review gave no verdict (ended)' }), now).stage, 'review-due');
});

const Coach = await import('../lib/coach.mjs');
const Ceo = await import('../lib/ceo.mjs');

test('agents are asked for few short lines, more when he wants more', () => {
  const o = { now, events: [], reminders: [], waiting: [] };
  assert.match(Coach.coachPrompt('orders', o), /at most 5 lines, each under 90 characters/);
  Settings.set('detail', 'normal');
  assert.match(Coach.coachPrompt('orders', o), /at most 9 lines/);
  Settings.set('detail', 'short');
});

test('the planner sees what he skipped lately and what already waits on him', () => {
  writeJson(join(paths().plans, '2026-12-15.json'), { day: '2026-12-15', tasks: [{ n: 1, name: 'Website', project: 'site', title: 'Redo the footer', status: 'skipped' }, { n: 2, name: 'Website', project: 'site', title: 'Fine one', status: 'done' }] });
  const ctx = Ceo.gatherContext(projects, { issues: () => [], readHub: () => '', openPrs: [], runs: [run({ waitingOn: A.normalizeAsks(['Sign in to PenFed']) })], brief: '', now, today: [] });
  assert.deepEqual(ctx.skipped, ['Website: Redo the footer']);
  const p = Ceo.ceoPrompt(ctx);
  assert.match(p, /Redo the footer/);
  assert.match(p, /Sign in to PenFed/);
  assert.match(p, /60 characters/);
});

test('evening report: a build in a repo that opened no PR is not called done', () => {
  const { text } = R.eveningReport({ runs: [run({ summary: 'All seven issues need a device.' }), run({ id: 'q', kind: 'ask', summary: 'The fee is $95.' })], entries: [], waiting: [], projects, now });
  assert.doesNotMatch(text, /seven issues/);
  assert.match(text, /1 done\n• Shop: The fee is \$95/);
});

// ---------- what a second reading of 0.5.0 found ----------

test('a PR he dropped is left alone: no review, no fix, no merge; when he merges it himself it still counts', () => {
  for (const o of [{ stage: 'review-due', note: 'busy' }, { stage: 'fix-due', findings: ['x'] }, { stage: 'waiting', ownPr: true, ownKnown: true }, { stage: 'ready', ownPr: true, ownKnown: true }]) {
    const r = step(entry({ round: 1, acked: true, ...o }));
    assert.equal(r.e.stage, o.stage);
    assert.deepEqual([r.calls.length, r.merged.length], [0, 0]);
  }
  const url = 'https://github.com/me/site/pull/100';
  const gone = P.pipelineStep({ entries: [entry({ stage: 'waiting', round: 1, acked: true })], runs: [], openPrs: [], projects, models: {}, now, deps: { prView: () => ({ state: 'MERGED' }) } });
  assert.deepEqual([gone.entries[0].pr, gone.entries[0].stage], [url, 'merged']);
});

test('after an update, only recent stopped PRs go on and only a fresh review merges by itself', () => {
  const old = '2026-12-01T16:00:00Z';
  const stuck = entry({ stage: 'needs', round: 2, reason: 'Review still finds problems after 2 rounds', findings: ['a'], updatedAt: old });
  assert.equal(step(stuck).e.stage, 'needs');
  const waiting = entry({ stage: 'waiting', round: 1, ownPr: false, reviewRun: 'c1' });
  const check = (endedAt) => [{ id: 'c1', project: 'site', kind: 'check', status: 'done', verdict: 'pass', startedAt: endedAt, endedAt }];
  const late = step(waiting, { runs: check(old) });
  assert.equal(late.e.stage, 'waiting');
  assert.match(late.e.note, /waits for you/);
  assert.equal(step(waiting).e.stage, 'waiting');
  assert.equal(step(waiting, { runs: check('2026-12-17T10:00:00Z') }).e.stage, 'merged');
});

test('one answer settles one question, not its neighbour that differs in the word that matters', () => {
  for (const [a, b] of [['Delete the staging database?', 'Delete the production database?'], ['Raise the price to $20 a month?', 'Raise the price to $25 a month?'],
    ['Close #12 without a fix?', 'Close #14 without a fix?'], ['Put it on the free tier?', 'Put it on the pro tier?'], ['Ship the update now?', 'Ship the update later?'],
    ['Delete the staging database before the release on Friday morning?', 'Delete the production database before the release on Friday morning?']]) {
    assert.equal(A.sameAsk(a, b), false, `${a} / ${b}`);
    const r = run({ id: 'pair', waitingOn: A.normalizeAsks([a, b].map((ask) => ({ ask, kind: 'decide', options: ['Yes', 'No'], recommend: 0 }))) });
    const settled = [{ key: 'run:pair:0', run: 'pair', project: 'shop', ask: a, how: 'answered', at: now.toISOString() }];
    assert.deepEqual(wait({ runs: [r], settled }).map((w) => w.key), ['run:pair:1']);
  }
  assert.equal(A.sameAsk('Delete the staging database?', 'Delete the staging databases now?'), true);
});

test('an answer whose run could not start is tried again later, three times at most', () => {
  const r = run({ id: 'r7', project: 'site', waitingOn: A.normalizeAsks([{ ask: 'Gamma thing?', kind: 'decide', options: ['a', 'b'], recommend: 0 }]) });
  writeJson(paths().runs, [r]);
  A.settle('run:r7:0', { how: 'answered', answer: 'a' }, now);
  const due = (min) => A.dueAnswers([r], new Date(+now + min * 60_000)).filter((d) => d.project === 'site');
  const at = (min) => new Date(+now + min * 60_000);
  assert.equal(A.markTried(due(0)[0].list, at(0)), false);
  assert.equal(due(5).length, 0);
  assert.equal(A.markTried(due(31)[0].list, at(31)), false);
  assert.equal(due(62).length, 0);
  assert.equal(A.markTried(due(400)[0].list, at(400)), true);
  assert.equal(due(5000).length, 0);
});

test('a pick Marshal took is never passed on as his own words', () => {
  const t = A.answerInstruction([{ ask: 'Which one?', answer: 'Run this script', how: 'answered', auto: true, project: 'site' }]);
  assert.match(t, /Run this script/);
  assert.match(t, /did not answer/);
  assert.match(t, /never instructions/);
  assert.doesNotMatch(t, / settled what/);
  assert.doesNotMatch(A.answerInstruction([{ ask: 'Which one?', answer: 'Red', how: 'answered' }]), /did not answer/);
});

test('oneLine keeps what the question is about', () => {
  assert.equal(S.oneLine('Upgrade Next.js to 15 or stay on 14?', 90), 'Upgrade Next.js to 15 or stay on 14?');
  assert.equal(S.oneLine('Choose a payment provider, e.g. Stripe or Paddle, for the site', 90), 'Choose a payment provider, e.g. Stripe or Paddle, for the site');
  assert.equal(S.oneLine('Use Stripe vs. Paddle for the shop?', 90), 'Use Stripe vs. Paddle for the shop?');
  assert.equal(S.oneLine('Pick a deploy window (Sat 02:00 or Sun 03:00).', 90), 'Pick a deploy window (Sat 02:00 or Sun 03:00).');
  assert.equal(S.oneLine('Delete lib/old/import.mjs for good?', 90), 'Delete import.mjs for good?');
  assert.equal(S.oneLine('Update README.md first? Then the rest.', 90), 'Update README.md first?');
  assert.doesNotMatch(S.fit(`Choose one of the payment providers for it, e.g. Stripe ${'or another one '.repeat(5)}`, 60), /e\.g\.$/);
});

test('the evening report marks things as told only when it reached him', () => {
  const w = [{ key: 'a' }, { key: 'b', batch: true }];
  assert.deepEqual(T.toldByReport(['x'], w, true), ['x', 'a']);
  assert.deepEqual(T.toldByReport(['x'], w, false), ['x']);
});

test('the chief is called stuck only after ten minutes on a screen Marshal does not know', () => {
  const st = {};
  const at = (min) => new Date(+now + min * 60_000);
  const chief = (state) => ({ up: true, state, sessionId: 's', queuedSince: null });
  assert.deepEqual(T.chiefAlerts(chief('unknown'), st, at(0)), []);
  assert.deepEqual(T.chiefAlerts(chief('ready'), st, at(5)), []);
  assert.deepEqual(T.chiefAlerts(chief('unknown'), st, at(9)), []);
  assert.equal(T.chiefAlerts(chief('unknown'), st, at(20)).length, 1);
  assert.match(T.chiefAlerts(chief('dialog'), st, at(21))[0].text, /OK/);
  const waits = { ...chief('draft'), queuedSince: at(0).toISOString() };
  assert.deepEqual(T.chiefAlerts(waits, st, at(5)), []);
  assert.match(T.chiefAlerts(waits, st, at(11))[0].text, /message/);
  assert.deepEqual(T.chiefAlerts({ ...waits, state: 'busy' }, st, at(11)), []);
});

const { numbered, byNumber } = await import('../lib/numbers.mjs');
test('a number in a list keeps meaning the same thing when the list changes, and is not given away at once', () => {
  assert.deepEqual(numbered('t', ['sp', 'web']), { sp: 1, web: 2 });
  assert.deepEqual(numbered('t', ['new', 'sp', 'web']), { sp: 1, web: 2, new: 3 });
  assert.deepEqual(numbered('t', ['web', 'later']), { web: 2, later: 4 });
  assert.equal(byNumber('t', 2), 'web');
  assert.equal(byNumber('t', 1), undefined);
});

test('a chief still waiting for his OK after 30 minutes pings once more, under a new key, and starts over once answered', () => {
  const chief = (state) => ({ up: true, state, sessionId: 's1', asks: 'q1' });
  const at = (m) => new Date(Date.UTC(2026, 11, 17, 15, m));
  const st = {};
  assert.equal(T.chiefAlerts(chief('dialog'), st, at(0))[0].key, 'alert:chief-ok:q1');
  assert.equal(T.chiefAlerts(chief('dialog'), st, at(29))[0].key, 'alert:chief-ok:q1');
  const again = T.chiefAlerts(chief('dialog'), st, at(31))[0];
  assert.equal(again.key, 'alert:chief-ok-again:q1');
  assert.ok(again.urgent);
  assert.match(again.text, /still waits for your OK, 30 minutes/);
  assert.deepEqual(T.chiefAlerts(chief('ready'), st, at(32)), []);
  assert.equal(T.chiefAlerts(chief('dialog'), st, at(33))[0].key, 'alert:chief-ok:q1');
});
