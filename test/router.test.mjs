import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { pickModel, loadModels, authArgs } = await import('../lib/router.mjs');

const config = loadModels();
const zero = { fable: 0, opus: 0 };

test('triage uses the local model when it is on and answering', () => {
  const on = { ...config, local: { ...config.local, enabled: true, model: 'qwen3:8b' } };
  assert.deepEqual(pickModel('triage', { weekRuns: zero, config: on, localUp: true }),
    { tier: 'local', model: 'qwen3:8b', fallback: null });
});

test('triage falls back to haiku when local is off or down', () => {
  assert.equal(pickModel('triage', { weekRuns: zero, config, localUp: true }).tier, 'haiku');
  const on = { ...config, local: { ...config.local, enabled: true, model: 'x' } };
  assert.equal(pickModel('triage', { weekRuns: zero, config: on, localUp: false }).tier, 'haiku');
});

test('build and ask go to opus', () => {
  assert.deepEqual(pickModel('build', { weekRuns: zero, config, localUp: false }),
    { tier: 'opus', model: 'opus', fallback: null });
  assert.equal(pickModel('ask', { weekRuns: zero, config, localUp: false }).tier, 'opus');
});

test('review, design and plan go to fable with opus as fallback', () => {
  for (const kind of ['review', 'design', 'plan']) {
    assert.deepEqual(pickModel(kind, { weekRuns: zero, config, localUp: false }),
      { tier: 'fable', model: 'fable', fallback: 'opus' });
  }
});

test('reviews and PR checks drop to sonnet once the weekly fable cap of 10 is reached', () => {
  for (const kind of ['review', 'check']) {
    assert.deepEqual(pickModel(kind, { weekRuns: { fable: 10, opus: 0 }, config, localUp: false }),
      { tier: 'sonnet', model: 'sonnet', fallback: null });
    assert.equal(pickModel(kind, { weekRuns: { fable: 9, opus: 0 }, config, localUp: false }).tier, 'fable');
  }
});

test('design and plan still drop to opus at the fable cap', () => {
  for (const kind of ['design', 'plan']) {
    assert.equal(pickModel(kind, { weekRuns: { fable: 10, opus: 0 }, config, localUp: false }).tier, 'opus');
  }
});

test('the weekly opus cap is 25 runs', () => {
  assert.equal(config.weeklyRunCaps.opus, 25);
});

test('sonnet signs in with the subscription by default', () => {
  assert.equal(config.auth.byTier.sonnet, 'subscription');
  assert.deepEqual(authArgs('sonnet', config), []);
});

test('unknown kind throws', () => {
  assert.throws(() => pickModel('dance', { weekRuns: zero, config, localUp: false }), /unknown kind/);
});

test('authArgs is empty for the subscription login', () => {
  assert.deepEqual(authArgs('haiku', config), []);
});

test('authArgs hands an API key from the Keychain through apiKeyHelper', () => {
  const api = { ...config, auth: { ...config.auth, byTier: { ...config.auth.byTier, fable: 'api' } } };
  const args = authArgs('fable', api);
  assert.equal(args[0], '--settings');
  // A key saved under the old name (marshal-anthropic-api) is read when there is no new one.
  assert.match(JSON.parse(args[1]).apiKeyHelper, /^security find-generic-password -s marshal-anthropic-api -w(?: 2>\/dev\/null \|\| security find-generic-password -s [\w-]+ -w)?$/);
});

test('loadModels applies per-machine auth and local overrides from MARSHAL_HOME/config.json', () => {
  writeFileSync(join(process.env.MARSHAL_HOME, 'config.json'),
    JSON.stringify({ auth: { byTier: { haiku: 'api' } }, local: { enabled: true, model: 'qwen3:8b' } }));
  const m = loadModels();
  assert.equal(m.auth.byTier.haiku, 'api');
  assert.equal(m.auth.byTier.opus, 'subscription');
  assert.equal(m.local.model, 'qwen3:8b');
  assert.equal(m.local.url, 'http://localhost:11434');
});
