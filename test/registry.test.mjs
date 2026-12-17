import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { loadProjects, findProject, setFlag } = await import('../lib/registry.mjs');

test('findProject matches id, name and alias, case-insensitive', () => {
  const ps = loadProjects();
  assert.equal(findProject(ps, 'sp').id, 'shop');
  assert.equal(findProject(ps, 'Shop').id, 'shop');
  assert.equal(findProject(ps, '168').id, 'weekly');
  assert.equal(findProject(ps, 'Inkwell').id, 'inkwell');
});

test('findProject returns null for unknown text', () => {
  assert.equal(findProject(loadProjects(), 'nope'), null);
});

test('setFlag round-trips through overrides without touching projects.json', () => {
  setFlag('shop', 'autopilot', false);
  assert.equal(findProject(loadProjects(), 'shop').autopilot, false);
  setFlag('shop', 'autopilot', true);
  assert.equal(findProject(loadProjects(), 'shop').autopilot, true);
});

test('setFlag rejects unknown project and unknown key', () => {
  assert.throws(() => setFlag('nope', 'active', true), /unknown project/);
  assert.throws(() => setFlag('shop', 'path', '/x'), /unknown flag/);
});

test('setFlag: autoMerge is a per-project switch', async () => {
  const { setFlag, loadProjects } = await import('../lib/registry.mjs');
  setFlag('inkwell', 'autoMerge', true);
  assert.equal(loadProjects().find((p) => p.id === 'inkwell').autoMerge, true);
  setFlag('inkwell', 'autoMerge', false);
  assert.equal(loadProjects().find((p) => p.id === 'inkwell').autoMerge, false);
  assert.equal(loadProjects().find((p) => p.id === 'website').autoMerge, true);
});

test('re-graded: auto-merge can never be switched on for Shop, Studio or the trading bot', async () => {
  const { setFlag } = await import('../lib/registry.mjs');
  for (const id of ['shop', 'studio', 'ledger']) assert.throws(() => setFlag(id, 'autoMerge', true), /always waits/);
  setFlag('ledger', 'autoMerge', false);
});

test('locks come from the project list: "locked" never auto-merges, "ownerOnly" is kept from shared people', async () => {
  const { autoMergeLocked, ownerOnly } = await import('../lib/registry.mjs');
  const { writeFileSync } = await import('node:fs');
  const { paths } = await import('../lib/paths.mjs');
  writeFileSync(join(process.env.MARSHAL_HOME, 'projects.json'), JSON.stringify([
    { id: 'shop', name: 'Shop', path: '~/x', kind: 'code', locked: true },
    { id: 'rules', name: 'Rules', path: '~/y', kind: 'code', ownerOnly: true },
    { id: 'site', name: 'Site', path: '~/z', kind: 'code' },
  ]));
  try {
    assert.equal(paths().projects, join(process.env.MARSHAL_HOME, 'projects.json'));
    assert.deepEqual(['shop', 'rules', 'site'].map(autoMergeLocked), [true, false, false]);
    assert.deepEqual(['shop', 'rules', 'site'].map(ownerOnly), [true, true, false]);
    assert.throws(() => setFlag('shop', 'autoMerge', true), /always waits/);
  } finally {
    (await import('node:fs')).rmSync(join(process.env.MARSHAL_HOME, 'projects.json'));
  }
  assert.notEqual(paths().projects, join(process.env.MARSHAL_HOME, 'projects.json'));
});

test('no project list yet means no projects, but a broken one still stops Marshal', async () => {
  const { writeFileSync, rmSync } = await import('node:fs');
  const missing = join(process.env.MARSHAL_HOME, 'none', 'projects.json');
  assert.deepEqual(loadProjects(missing), []);
  const broken = join(process.env.MARSHAL_HOME, 'broken.json');
  writeFileSync(broken, '{ not json');
  try { assert.throws(() => loadProjects(broken), /cannot read/); } finally { rmSync(broken); }
});
