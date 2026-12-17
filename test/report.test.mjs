import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-report-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { eveningDue, eveningReport, saveReport, loadReports } = await import('../lib/report.mjs');
const { planMessage } = await import('../lib/plan.mjs');

const projects = [{ id: 'website', name: 'Website' }, { id: 'shop', name: 'Shop' },
  { id: 'weekly', name: '168' }];

test('eveningDue: once a day from 6:00 PM CT, or the configured time', () => {
  assert.equal(eveningDue(new Date('2026-12-17T23:59:00Z'), {}, {}), false); // 5:59 PM CST
  assert.equal(eveningDue(new Date('2026-12-18T00:00:00Z'), {}, {}), true); // 6:00 PM CST
  assert.equal(eveningDue(new Date('2026-12-18T03:00:00Z'), { eveningDay: '2026-12-17' }, {}), false);
  assert.equal(eveningDue(new Date('2026-12-18T00:00:00Z'), {}, { eveningAt: '20:30' }), false);
  assert.equal(eveningDue(new Date('2026-12-18T02:30:00Z'), {}, { eveningAt: '20:30' }), true);
});

test('eveningReport: merges, merge-ready PRs, needs-you items and running runs, with links', () => {
  const now = new Date('2026-12-18T00:05:00Z');
  const r = eveningReport({
    now, projects,
    entries: [{ pr: 'https://github.com/someone/website/pull/7', project: 'website', number: 7, title: 'Real projects',
      stage: 'merged', mergedBy: 'marshal', mergedAt: '2026-12-17T20:00:00Z' },
    { pr: 'https://github.com/someone/website/pull/2', project: 'website', number: 2, title: 'Old',
      stage: 'merged', mergedBy: 'marshal', mergedAt: '2026-12-15T20:00:00Z' }],
    runs: [{ id: 'a', project: 'shop', kind: 'build', status: 'done', summary: 'Re-read 20 cards',
      endedAt: '2026-12-17T19:00:00Z', prUrl: null },
    { id: 'c', project: 'website', kind: 'check', status: 'done', summary: 'review', endedAt: '2026-12-17T19:00:00Z' },
    { id: 'b', project: 'weekly', kind: 'build', status: 'running', instruction: 'Import a sheet',
      startedAt: '2026-12-17T22:00:00Z' }],
    waiting: [{ key: 'merge:u3', text: 'Merge Shop #3: review passed, CI passed. Docs only',
      url: 'https://github.com/someone/shop/pull/3', batch: true },
    { key: 'run:x:0', text: 'Register the Google OAuth app', url: 'https://github.com/someone/inkwell/issues/53' }],
  });
  assert.match(r.text, /^Evening, Dec 17/);
  assert.match(r.text, /1 for you\n• \[Register the Google OAuth app\]\(https:\/\/github.com\/someone\/inkwell\/issues\/53\)/);
  assert.match(r.text, /1 ready to merge: say "merge all"\n• \[Merge Shop #3/);
  assert.match(r.text, /2 done\n• \[Website: Real projects \(merged\)\]\(https:\/\/github.com\/someone\/website\/pull\/7\)\n• Shop: Re-read 20 cards/);
  assert.doesNotMatch(r.text, /Old|: review\n/);
  assert.match(r.text, /1 agent still working/);
  assert.equal(r.sections.ready.length, 1);
});

test('eveningReport: a quiet day says so', () => {
  const r = eveningReport({ now: new Date('2026-12-18T00:05:00Z'), projects, entries: [], runs: [], waiting: [] });
  assert.match(r.text, /Quiet day/);
});

test('the morning plan speaks as the chief and asks for a go', () => {
  const text = planMessage({ summary: 'Revenue first.', tasks: [
    { n: 1, name: 'Shop', kind: 'build', title: 'Re-read cards', status: 'proposed' },
    { n: 2, name: 'Studio', kind: 'plan', title: 'Report offer', status: 'skipped' }] });
  assert.equal(text, "Today's plan: 1 task to approve\n1. Shop: Re-read cards\nSay \"go\", or \"skip 2\".");
});

test('reports are kept per day', () => {
  saveReport('2026-12-17', { kind: 'evening', at: '2026-12-18T00:05:00Z', text: 'E' });
  saveReport('2026-12-17', { kind: 'morning', at: '2026-12-17T12:30:00Z', text: 'M' });
  assert.deepEqual(loadReports('2026-12-17').map((r) => r.kind), ['evening', 'morning']);
  assert.deepEqual(loadReports('2026-12-16'), []);
});

test('fix I3: PRs on hold are counted in the evening report', () => {
  const r = eveningReport({ now: new Date('2026-12-18T00:05:00Z'), projects, entries: [], runs: [],
    waiting: [{ key: 'hold:u', text: 'Website #7 waits: Opus is at its weekly cap of 40 runs', url: 'https://github.com/someone/website/pull/7', batch: true }] });
  assert.match(r.text, /1 on hold/);
});
