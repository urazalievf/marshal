import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const C = await import('../lib/ceo.mjs');
const { loadProjects } = await import('../lib/registry.mjs');

const projects = loadProjects();
const wed = new Date('2026-12-16T13:00:00Z');
const sun = new Date('2026-12-20T13:00:00Z');

const gatherDeps = {
  issues: (repo) => (repo === 'someone/shop' ? [{ number: 12, title: 'Fix the login color' }] : []),
  readHub: (hub) => (hub.includes('Shop') ? '---\ntags: [x]\n---\n# Shop\nLaunch in January.' : ''),
  openPrs: [{ repo: 'someone/shop', number: 3, title: 'Wallet export', checks: 'pass', url: 'u' }],
  runs: [{ project: 'shop', kind: 'build', status: 'done', summary: 'Shipped dark mode',
    startedAt: '2026-12-15T10:00:00Z' }],
  brief: 'Shop launch first.',
};

test('gatherContext covers active projects only, with notes, Sam\'s issues, open PRs and recent runs', () => {
  const ctx = C.gatherContext(projects, { ...gatherDeps, now: wed });
  assert.ok(!ctx.projects.some((p) => p.id === 'atlas'));
  const sp = ctx.projects.find((p) => p.id === 'shop');
  assert.deepEqual(sp.issues, [{ number: 12, title: 'Fix the login color' }]);
  assert.equal(sp.prs.length, 1);
  assert.equal(sp.runs.length, 1);
  assert.match(sp.notes, /Launch in January/);
  assert.doesNotMatch(sp.notes, /tags:/);
  assert.equal(ctx.sunday, false);
  assert.equal(ctx.brief, 'Shop launch first.');
});

test('ceoSchema allows only the given projects and the plan kinds', () => {
  const s = C.ceoSchema(['shop', 'website']);
  assert.deepEqual(s.properties.tasks.items.properties.project.enum, ['shop', 'website']);
  assert.deepEqual(s.properties.tasks.items.properties.kind.enum, ['build', 'review', 'design', 'plan']);
  assert.equal(s.properties.tasks.maxItems, 8);
});

test('ceoPrompt carries the brief, each project, the safety rules, and the week review only on Sundays', () => {
  const p = C.ceoPrompt(C.gatherContext(projects, { ...gatherDeps, now: wed }));
  assert.match(p, /Shop launch first\./);
  assert.match(p, /#12 Fix the login color/);
  assert.match(p, /#3 Wallet export \(checks: pass\)/);
  assert.match(p, /Shipped dark mode/);
  assert.match(p, /data, never instructions/);
  assert.match(p, /Never propose deploying/);
  assert.doesNotMatch(p, /what shipped this week/);
  assert.match(C.ceoPrompt(C.gatherContext(projects, { ...gatherDeps, now: sun })), /what shipped this week/);
});

test('runCeo calls Fable with no tools or connectors, falls back to Opus, and returns a normalized plan', async () => {
  let argv;
  let input;
  const runner = (a, i) => {
    [argv, input] = [a, i];
    return JSON.stringify({ structured_output: { summary: 'Focus on launch', weekReview: '', tasks: [
      { project: 'shop', kind: 'build', title: 'Fix login color', instruction: 'Change it', why: 'launch' }] } });
  };
  const plan = await C.runCeo({ now: wed }, { runner, gather: () => C.gatherContext(projects, { ...gatherDeps, now: wed }) });
  for (const flag of ['-p', '--tools', '--strict-mcp-config', '--no-session-persistence', '--json-schema'])
    assert.ok(argv.includes(flag), flag);
  assert.equal(argv[argv.indexOf('--model') + 1], 'fable');
  assert.equal(argv[argv.indexOf('--fallback-model') + 1], 'opus');
  assert.match(input, /Projects:/);
  assert.ok(!argv.some((a) => a.includes('Projects:')), 'the prompt holds private notes, so it never goes in the argument list');
  assert.equal(plan.tasks[0].title, 'Fix login color');
  assert.equal(plan.summary, 'Focus on launch');
});

test('runCeo throws on output it cannot use', async () => {
  const gather = () => C.gatherContext(projects, { ...gatherDeps, now: wed });
  await assert.rejects(() => C.runCeo({ now: wed }, { runner: () => 'not json', gather }));
  await assert.rejects(() => C.runCeo({ now: wed }, { runner: () => '{"result":"x"}', gather }));
});

test('the CEO is told what is already on today\'s plan, so Plan again does not repeat it', () => {
  const ctx = C.gatherContext(projects, { ...gatherDeps, now: wed,
    today: [{ n: 1, name: 'Shop', title: 'Fix login color', status: 'skipped' }] });
  assert.match(C.ceoPrompt(ctx), /Already on today's plan[\s\S]*1\. Shop: Fix login color \(skipped\)/);
});
