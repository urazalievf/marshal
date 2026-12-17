import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardRows, publish } from '../lib/publish.mjs';

// Never the real data folder.
process.env.MARSHAL_HOME = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'marshal-iso-'));

const board = {
  generatedAtText: 'Dec 16, 1:00 PM CT',
  waiting: [{ key: 'pr:u', project: 'app', text: 'Review and merge app #1', url: 'https://github.com/someone/shop/pull/1' }],
  running: [{ id: 'r1', project: 'shop', kind: 'build', model: 'opus', instruction: 'next batch', since: 'Dec 16, 12:00 PM CT' }],
  recent: [{ id: 'r0', project: 'website', kind: 'ask', status: 'done', summary: 'S', prUrl: null, ended: 'Dec 16, 11:00 AM CT' }],
  projects: [{ id: 'shop', name: 'Shop', active: true, autopilot: true, running: 1, repoUrl: 'https://github.com/someone/shop' }],
  usage: { opus: 9683, fable: 1515 },
  ci: { projected: 682, over75: false },
  loginExpires: 'Dec 18, 3:59 PM CT',
};

test('boardRows writes a header, typed rows, and pads to 80 rows of 6 cells', () => {
  const rows = boardRows(board);
  assert.equal(rows.length, 80);
  assert.ok(rows.every((r) => r.length === 6 && r.every((c) => typeof c === 'string')));
  assert.deepEqual(rows[0], ['type', 'project', 'text', 'link', 'detail', 'when']);
  assert.deepEqual(rows[1], ['meta', '', 'Dec 16, 1:00 PM CT', '', 'ci 682 false', 'Dec 18, 3:59 PM CT']);
  assert.deepEqual(rows.find((r) => r[0] === 'waiting'), ['waiting', 'app', 'Review and merge app #1', 'https://github.com/someone/shop/pull/1', 'pr:u', '']);
  assert.deepEqual(rows.find((r) => r[0] === 'project'), ['project', 'Shop', 'active autopilot', 'https://github.com/someone/shop', '1', '']);
  assert.deepEqual(rows.find((r) => r[0] === 'usage' && r[1] === 'opus'), ['usage', 'opus', '9683', '', '', '']);
  assert.ok(rows.slice(-1)[0].every((c) => c === ''));
});

test('publish posts the rows with the secret to the feed URL from the Keychain', async () => {
  const sent = [];
  const keychain = (name) => ({ 'marshal-coach-feed-url': 'https://script.google.com/macros/s/X/exec', 'marshal-coach-secret': 'S'.repeat(48) })[name];
  const post = async (url, body) => { sent.push({ url, body: JSON.parse(body) }); return { ok: true, rows: 80 }; };
  const res = await publish(board, { keychain, post });
  assert.deepEqual(res, { ok: true });
  assert.equal(sent[0].url, 'https://script.google.com/macros/s/X/exec');
  // The kind the Coach feed web app expects (it was set up as Marshal's).
  assert.equal(sent[0].body.kind, (await import('../lib/legacy.mjs')).OLD.feedKind || 'marshal');
  assert.equal(sent[0].body.secret, 'S'.repeat(48));
  assert.equal(sent[0].body.rows.length, 80);
});

test('publish reports a missing feed URL and a refused write', async () => {
  assert.deepEqual(await publish(board, { keychain: () => null, post: async () => ({ ok: true }) }),
    { ok: false, reason: 'no feed url in Keychain (marshal-coach-feed-url)' });
  const keychain = () => 'x';
  assert.deepEqual(await publish(board, { keychain, post: async () => ({ ok: false, error: 'not allowed' }) }),
    { ok: false, reason: 'not allowed' });
  assert.equal((await publish(board, { keychain, post: async () => { throw new Error('offline'); } })).reason, 'offline');
});
