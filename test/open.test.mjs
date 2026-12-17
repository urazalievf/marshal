import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-open-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-openv-'));
const { tz, zoneLabel } = await import('../lib/when.mjs');

test('the time zone comes from MARSHAL_TZ, then Settings, then the Mac', () => {
  const saved = process.env.MARSHAL_TZ;
  try {
    delete process.env.MARSHAL_TZ;
    assert.equal(tz(), Intl.DateTimeFormat().resolvedOptions().timeZone);
    writeFileSync(join(process.env.MARSHAL_HOME, 'config.json'), JSON.stringify({ timezone: 'Europe/Berlin' }));
    assert.equal(tz(), 'Europe/Berlin');
    process.env.MARSHAL_TZ = 'America/Los_Angeles';
    assert.equal(tz(), 'America/Los_Angeles');
  } finally {
    if (saved === undefined) delete process.env.MARSHAL_TZ; else process.env.MARSHAL_TZ = saved;
    writeFileSync(join(process.env.MARSHAL_HOME, 'config.json'), '{}');
  }
});

test('zone labels read the way people say them', () => {
  const saved = process.env.MARSHAL_TZ;
  const jan = new Date('2026-01-15T18:00:00Z');
  try {
    for (const [zone, want] of [['America/Chicago', 'CT'], ['America/New_York', 'ET'], ['America/Los_Angeles', 'PT'], ['America/Denver', 'MT']]) {
      process.env.MARSHAL_TZ = zone;
      assert.equal(zoneLabel(jan), want);
    }
    process.env.MARSHAL_TZ = 'Asia/Tokyo';
    assert.match(zoneLabel(jan), /^(GMT\+9|JST)$/);
  } finally {
    if (saved === undefined) delete process.env.MARSHAL_TZ; else process.env.MARSHAL_TZ = saved;
  }
});

// The code and the console carry no one's personal names, projects or accounts. The words to look for are kept in a
// private list outside the shared code (scripts/public/denylist.txt); without it the check has nothing to compare.
const conf = (o) => writeFileSync(join(process.env.MARSHAL_HOME, 'config.json'), JSON.stringify(o));

test('extra connector tools come from config.json, and only tools that read', async () => {
  const { agent } = await import('../lib/settings.mjs');
  const { projectOff } = await import('../lib/dispatch.mjs');
  const base = agent('money').tools.length;
  conf({ extraTools: { money: ['mcp__claude_ai_Wallet__get_cards', 'mcp__claude_ai_Broker__place_equity_order', 'mcp__x__send_message', 'not a tool'],
    balances: ['mcp__claude_ai_Wallet__list_credits'] }, extraReads: { money: ['Wallet'] }, offLimits: ['mcp__claude_ai_Wallet'] });
  try {
    const m = agent('money');
    assert.ok(m.tools.includes('mcp__claude_ai_Wallet__get_cards'));
    assert.equal(m.tools.length, base + 1);
    assert.ok(m.reads.includes('Wallet'));
    assert.ok(agent('balances').tools.includes('mcp__claude_ai_Wallet__list_credits'));
    assert.ok(!(agent('career').tools || []).length);
    assert.ok(projectOff().includes('mcp__claude_ai_Wallet'));
    assert.ok(projectOff().includes('mcp__claude_ai_Gmail'));
  } finally { conf({}); }
});

test('the vault comes from MARSHAL_VAULT, then config.json, then a notes folder in the data folder', async () => {
  const { paths } = await import('../lib/paths.mjs');
  const saved = process.env.MARSHAL_VAULT;
  try {
    delete process.env.MARSHAL_VAULT;
    conf({});
    assert.equal(paths().vault, join(process.env.MARSHAL_HOME, 'notes'));
    conf({ vault: '~/Notes/Mine' });
    assert.match(paths().vault, /\/Notes\/Mine$/);
    process.env.MARSHAL_VAULT = '/tmp/v';
    assert.equal(paths().vault, '/tmp/v');
  } finally { process.env.MARSHAL_VAULT = saved; conf({}); }
});

test('the background jobs are named from config.json, else local.marshal', async () => {
  const { labels } = await import('../lib/service.mjs');
  assert.deepEqual(labels({}), { tick: 'local.marshal', console: 'local.marshal.console' });
  assert.deepEqual(labels({ launchdLabel: 'com.example.marshal' }), { tick: 'com.example.marshal', console: 'com.example.marshal.console' });
  assert.deepEqual(labels({ launchdLabel: 'bad label; rm' }), { tick: 'local.marshal', console: 'local.marshal.console' });
});

test('lib, bin, the tests and the console source hold no personal words', () => {
  const list = join(import.meta.dirname, '..', 'scripts', 'public', 'denylist.txt');
  if (!existsSync(list)) return;
  const words = readFileSync(list, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const hits = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) { if (f !== 'node_modules' && f !== 'dist') walk(p); continue; }
      if (!/\.(mjs|js|ts|tsx|css|html|json)$/.test(f)) continue;
      const text = readFileSync(p, 'utf8');
      for (const w of words) if (text.toLowerCase().includes(w.toLowerCase())) hits.push(`${p.split('/marshal/').pop()}: ${w}`);
    }
  };
  for (const d of ['lib', 'bin', 'test', join('console', 'src')]) {
    const p = join(import.meta.dirname, '..', d);
    if (existsSync(p)) walk(p);
  }
  assert.deepEqual(hits, []);
});

test("the coach uses the owner's own jobs and floor day from config.json, else plain defaults", async () => {
  const C = await import('../lib/coach.mjs');
  const o = { now: new Date('2026-12-17T13:00:00Z'), events: [], reminders: [], waiting: [], instructions: '' };
  const file = join(process.env.MARSHAL_HOME, 'config.json');
  try {
    writeFileSync(file, '{}');
    const plain = C.coachPrompt('orders', o);
    assert.match(plain, /Morning orders:/);
    assert.match(plain, /floor day with the smallest version of the plan/);
    writeFileSync(file, JSON.stringify({ coachJobs: { orders: 'Orders my way: row first.' }, coachFloor: '10 push-ups and a walk' }));
    const mine = C.coachPrompt('orders', o);
    assert.match(mine, /Orders my way: row first\./);
    assert.doesNotMatch(mine, /Morning orders:/);
    assert.match(mine, /floor day with 10 push-ups and a walk/);
    assert.match(C.coachPrompt('lunch', o), /Lunch check:/);
  } finally {
    writeFileSync(file, '{}');
  }
});
