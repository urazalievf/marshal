import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-test-'));
process.env.MARSHAL_VAULT = mkdtempSync(join(tmpdir(), 'marshal-vault-'));
const { createServer, liveWaiting, prWatcher } = await import('../lib/server.mjs');
const OWNER = (await import('../lib/people.mjs')).ownerHere();

const calls = [];
const rec = (name, out = { ok: true }) => (...a) => (calls.push([name, ...a]), out);
const deps = {
  page: () => '<!doctype html><title>Marshal</title>',
  state: () => ({ plan: null, agents: { running: [] } }),
  approve: rec('approve'), skip: rec('skip'), edit: rec('edit'), send: rec('send'), flag: rec('flag'),
  stop: rec('stop'), ack: rec('ack'), open: rec('open'), log: rec('log', 'line 1\nline 2'),
  brief: () => 'Launch first', setBrief: rec('setBrief'), planNow: rec('planNow', { started: true }),
  chief: () => ({ status: { up: true }, messages: [] }), chiefSend: rec('chiefSend'), permission: rec('permission'),
  chiefStart: rec('chiefStart'), chiefRestart: rec('chiefRestart'), chiefOpen: rec('chiefOpen'), merge: rec('merge'), pipeAck: rec('pipeAck'),
  asset: (name) => (name === 'app-1.js' ? { type: 'text/javascript; charset=utf-8', body: Buffer.from('ok()') } : null),
  boom: null,
};
let server;
let port;

before(async () => {
  server = createServer(deps);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => server.close());

const req = (method, path, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, method, path,
    headers: { host: `127.0.0.1:${port}`, ...(data ? { 'content-type': 'application/json' } : {}), ...headers } },
  (res) => {
    let text = '';
    res.on('data', (c) => (text += c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text,
      json: () => JSON.parse(text) }));
  });
  r.on('error', reject);
  if (data) r.write(data);
  r.end();
});
const post = (path, body) => req('POST', path, { body, headers: { 'x-marshal': '1' } });

test('a request with another Host is refused', async () => {
  const r = await req('GET', '/api/state', { headers: { host: 'evil.example:80' } });
  assert.equal(r.status, 403);
});

test('a write without the X-Marshal header changes nothing', async () => {
  calls.length = 0;
  const r = await req('POST', '/api/plan/approve', { body: { nums: 'all' } });
  assert.equal(r.status, 403);
  assert.equal(calls.length, 0);
});

test('no CORS: a preflight is refused and responses carry no allow-origin header', async () => {
  const r = await req('OPTIONS', '/api/plan/approve', { headers: { origin: 'https://evil.example',
    'access-control-request-method': 'POST', 'access-control-request-headers': 'x-marshal' } });
  assert.notEqual(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], undefined);
});

test('the page and the state are served', async () => {
  const page = await req('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  const st = await req('GET', '/api/state');
  assert.deepEqual(st.json(), { plan: null, agents: { running: [] } });
});

test('every action reaches its handler with its arguments', async () => {
  calls.length = 0;
  await post('/api/plan/approve', { nums: [1, 3] });
  await post('/api/plan/skip', { nums: 'all' });
  await post('/api/plan/edit', { n: 2, title: 'T', instruction: 'I', kind: 'review' });
  await post('/api/plan/now', {});
  await post('/api/send', { project: 'shop', kind: 'build', text: 'fix it' });
  await post('/api/projects/shop', { autopilot: false });
  await post('/api/runs/abc123/stop', {});
  await post('/api/runs/abc123/ack', {});
  await post('/api/runs/abc123/open', {});
  await req('PUT', '/api/brief', { body: { text: 'New brief' }, headers: { 'x-marshal': '1' } });
  assert.deepEqual(calls, [
    ['approve', [1, 3], OWNER], ['skip', 'all', OWNER], ['edit', 2, { title: 'T', instruction: 'I', kind: 'review' }],
    ['planNow'], ['send', 'shop', 'build', 'fix it', OWNER], ['flag', 'shop', 'autopilot', false],
    ['stop', 'abc123'], ['ack', 'abc123'], ['open', 'abc123'], ['setBrief', 'New brief']]);
  const log = await req('GET', '/api/runs/abc123/log');
  assert.deepEqual(log.json(), { text: 'line 1\nline 2' });
  assert.deepEqual((await req('GET', '/api/brief')).json(), { text: 'Launch first' });
});

test('bad JSON is a 400; a failing handler is a 500 with its message; unknown paths are 404', async () => {
  assert.equal((await req('POST', '/api/send', { body: '{nope', headers: { 'x-marshal': '1' } })).status, 400);
  deps.send = () => { throw new Error('Website is parked'); };
  const r = await post('/api/send', { project: 'website', kind: 'build', text: 'x' });
  assert.equal(r.status, 500);
  assert.deepEqual(r.json(), { error: 'Website is parked' });
  assert.equal((await req('GET', '/api/nope')).status, 404);
});

test('the console cannot be framed, and a cross-site write is refused even with the header', async () => {
  const page = await req('GET', '/');
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  calls.length = 0;
  const r = await req('POST', '/api/plan/now', { body: {}, headers: { 'x-marshal': '1', 'sec-fetch-site': 'cross-site' } });
  assert.equal(r.status, 403);
  assert.equal(calls.length, 0);
});

test('the built app: assets with their type, every other page path gets the app, no way out of the folder', async () => {
  const js = await req('GET', '/assets/app-1.js');
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /javascript/);
  assert.equal(js.text, 'ok()');
  assert.equal((await req('GET', '/assets/missing.js')).status, 404);
  assert.equal((await req('GET', '/assets/..%2F..%2Fpackage.json')).status, 404);
  assert.equal((await req('GET', '/assets/.env')).status, 404);
  const deep = await req('GET', '/work');
  assert.equal(deep.status, 200);
  assert.match(deep.headers['content-type'], /text\/html/);
});

test('a strict content policy: own scripts, styles and fonts only', async () => {
  const csp = (await req('GET', '/')).headers['content-security-policy'];
  for (const d of ["default-src 'self'", "script-src 'self'", "font-src 'self'", "connect-src 'self'", "base-uri 'none'"])
    assert.ok(csp.includes(d), d);
});

test('chief, merge and pipeline actions reach their handlers', async () => {
  calls.length = 0;
  assert.deepEqual((await req('GET', '/api/chief')).json(), { status: { up: true }, messages: [] });
  await post('/api/chief/send', { text: 'sp: fix it' });
  await post('/api/chief/permission', { id: 'abc12', behavior: 'deny' });
  await post('/api/chief/start', {});
  await post('/api/chief/restart', {});
  await post('/api/chief/open', {});
  await post('/api/prs/merge', { url: 'https://github.com/someone/shop/pull/3' });
  await post('/api/prs/merge', { url: 'https://github.com/someone/shop/pull/4', anyway: true });
  await post('/api/pipelines/ack', { url: 'https://github.com/someone/shop/pull/3' });
  await post('/api/projects/website', { autoMerge: true });
  assert.deepEqual(calls, [['chiefSend', 'sp: fix it', []], ['permission', 'abc12', 'deny'], ['chiefStart'], ['chiefRestart'], ['chiefOpen'],
    ['merge', 'https://github.com/someone/shop/pull/3', OWNER, { anyway: false }],
    ['merge', 'https://github.com/someone/shop/pull/4', OWNER, { anyway: true }], ['pipeAck', 'https://github.com/someone/shop/pull/3', OWNER],
    ['flag', 'website', 'autoMerge', true]]);
});

test('the console merges only open pull requests of his that Marshal knows about', async () => {
  const { makeDeps } = await import('../lib/server.mjs');
  assert.throws(() => makeDeps().merge('https://github.com/someone/else/pull/1'), /not an open pull request/i);
});

test('fix I1: the Merge button pins a reviewed PR to the reviewed commit', async () => {
  const { makeDeps } = await import('../lib/server.mjs');
  const { writeJson } = await import('../lib/store.mjs');
  const { paths } = await import('../lib/paths.mjs');
  const url = 'https://github.com/someone/shop/pull/3';
  writeJson(paths().state, { openPrs: [{ url, repo: 'someone/shop', number: 3 }] });
  writeJson(paths().pipelines, [{ pr: url, repo: 'someone/shop', number: 3, stage: 'waiting', reviewedSha: 'reviewed1' }]);
  const pins = [];
  const d = makeDeps({ prView: () => ({ state: 'OPEN', headRefOid: 'newer2' }), mergePr: (u, r, sha) => (pins.push(sha), { ok: true, method: 'merge' }) });
  d.merge(url);
  assert.deepEqual(pins, ['reviewed1']);
});

test('Today drops what ended since the 5-minute check: a chief alert once the chief moved on, a PR merged or closed on GitHub', () => {
  const pr = (n) => `https://github.com/o/r/pull/${n}`;
  const w = [
    { key: 'alert:chief-ok:abc', urgent: true }, { key: 'alert:chief:s1', urgent: true }, { key: 'alert:chief-msg:t1', urgent: true },
    { key: `merge:${pr(1)}`, url: pr(1) }, { key: `merge:${pr(2)}`, url: pr(2) }, { key: `hold:${pr(3)}`, url: pr(3) },
    { key: `draft:${pr(4)}`, url: pr(4) }, { key: 'life:x' },
  ];
  const prs = new Map([[pr(1), 'MERGED'], [pr(2), 'OPEN'], [pr(3), 'CLOSED'], [pr(4), 'MERGED']]);
  const keys = (chief) => liveWaiting(w, { chief, prs }).map((x) => x.key);
  assert.deepEqual(keys({ up: true, state: 'ready' }), [`merge:${pr(2)}`, 'life:x']);
  assert.deepEqual(keys({ up: true, state: 'dialog' }).slice(0, 1), ['alert:chief-ok:abc']);
  assert.deepEqual(keys({ up: true, state: 'unknown' }).slice(0, 1), ['alert:chief:s1']);
  assert.deepEqual(keys({ up: true, state: 'ready', queuedSince: 't1' }).slice(0, 1), ['alert:chief-msg:t1']);
  assert.deepEqual(keys({ up: false, state: 'off' }), [`merge:${pr(2)}`, 'life:x']);
  // Without a live reading nothing is taken away.
  assert.equal(liveWaiting(w, {}).length, w.length);
});

test('PRs on Today are looked up on GitHub at most once a minute, in the background', async () => {
  const asked = [];
  const watch = prWatcher(async (url) => { asked.push(url); return url.endsWith('/1') ? 'MERGED' : 'OPEN'; }, 60_000);
  const u = ['https://github.com/o/r/pull/1', 'https://github.com/o/r/pull/2'];
  assert.equal(watch(u, 1_000).size, 0);
  await new Promise((r) => setImmediate(r));
  const seen = watch(u, 2_000);
  assert.equal(seen.get(u[0]), 'MERGED');
  assert.equal(seen.get(u[1]), 'OPEN');
  assert.equal(asked.length, 2);
  watch(u, 30_000);
  watch(u, 70_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(asked.length, 4);
  // A lookup that fails keeps what was known.
  const bad = prWatcher(async () => { throw new Error('gh down'); }, 0);
  bad(u, 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(bad(u, 2).size, 0);
});

test('the 30-minute reminder leaves Today like the first alert once the chief moved on', () => {
  const w = [{ key: 'alert:chief-ok-again:abc', urgent: true }, { key: 'life:x' }];
  const keys = (chief) => liveWaiting(w, { chief, prs: new Map() }).map((x) => x.key);
  assert.deepEqual(keys({ up: true, state: 'ready' }), ['life:x']);
  assert.deepEqual(keys({ up: true, state: 'dialog' }), ['alert:chief-ok-again:abc', 'life:x']);
});
