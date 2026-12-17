import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { parseInbox, markLine } = await import('../lib/inbox.mjs');
const { triage, triageSchema } = await import('../lib/triage.mjs');
const { loadProjects } = await import('../lib/registry.mjs');
const { loadModels } = await import('../lib/router.mjs');

const note = `---\ntitle: Marshal inbox\n---\n# Inbox\n\n- [ ] sp: fix login color\n- [x] done thing → website (r1)\n  - [ ] nested idea\nplain line\n- [ ] 168: add settings\n`;

test('parseInbox returns only unchecked task lines', () => {
  assert.deepEqual(parseInbox(note).map((l) => l.text), ['sp: fix login color', 'nested idea', '168: add settings']);
});

test('markLine ticks one exact line and leaves every other byte alone', () => {
  const out = markLine(note, '- [ ] sp: fix login color', 'shop, run abc');
  assert.equal(out, note.replace('- [ ] sp: fix login color', '- [x] sp: fix login color → shop, run abc'));
});

test('markLine is a no-op when the line is gone', () => {
  assert.equal(markLine(note, '- [ ] vanished', 'x'), note);
});

test('triage schema enumerates project ids plus none', () => {
  const s = triageSchema(loadProjects());
  assert.ok(s.properties.project.enum.includes('shop'));
  assert.ok(s.properties.project.enum.includes('none'));
  assert.deepEqual(s.properties.kind.enum, ['build', 'review', 'design', 'plan', 'ask', 'life']);
});

test('triage returns the structured answer from the Haiku runner', async () => {
  const runner = () => JSON.stringify({ is_error: false,
    structured_output: { project: 'shop', kind: 'build', instruction: 'fix login color' } });
  const r = await triage('sp: fix login color', loadProjects(), loadModels(), { runner, localUp: false });
  assert.deepEqual(r, { project: 'shop', kind: 'build', instruction: 'fix login color', tier: 'haiku' });
});

test('triage maps none to null and survives a broken runner', async () => {
  const none = () => JSON.stringify({ structured_output: { project: 'none', kind: 'life', instruction: 'x' } });
  assert.equal((await triage('buy milk', loadProjects(), loadModels(), { runner: none })).project, null);
  const broken = () => 'not json';
  assert.equal(await triage('x', loadProjects(), loadModels(), { runner: broken }), null);
});

test('readInbox returns null only for a missing note; other read errors surface', async () => {
  const { readInbox } = await import('../lib/inbox.mjs');
  assert.equal(readInbox(join(process.env.MARSHAL_HOME, 'nope.md')), null);
  assert.throws(() => readInbox(process.env.MARSHAL_HOME), /EISDIR/);
});
