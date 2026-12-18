import http from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { paths, repoRoot } from './paths.mjs';
import { readJson, updateJson, writeJson } from './store.mjs';
import { loadProjects, findProject, setFlag, autoMergeLocked, ownerOnly } from './registry.mjs';
import { loadModels } from './router.mjs';
import { dispatch, zoneDay, isStuck } from './dispatch.mjs';
import { weekRunCounts, zoneTime } from './tick.mjs';
import { weeklyUsage } from './usage.mjs';
import { removeSession } from './agents.mjs';
import { loadPlan, updatePlan, approveTasks, skipTasks, editTask, startQueued, readBrief } from './plan.mjs';
import { prView, mergePr } from './github.mjs';
import { oneMoreRound } from './pipeline.mjs';
import { mergeOne, mergeReviewed, readyToMerge } from './merge.mjs';
import { settle } from './asks.mjs';
import { chiefStatus, readThread, dropMessage, pendingPermissions, answerPermission, deliver, queuedMessages, queuedList, unqueue, stopChief, readStep, chiefDirs } from './chief.mjs';
import { setMode, modeInfo } from './chief-mode.mjs';
import { listCommands, commandOf } from './chief-skills.mjs';
import { saveUpload, attachable, withFiles, MAX_UPLOAD } from './chief-files.mjs';
import { sessionUp, restartChief, chiefStale } from './service.mjs';
import { loadReports } from './report.mjs';
import * as Settings from './settings.mjs';
import * as Life from './life.mjs';
import { runSpecialist, draftReply, RUNNABLE } from './specialists.mjs';
import { loadDeadlines, saveDeadlines } from './deadlines.mjs';
import { activity } from './think.mjs';
import { callHelper, helperReady } from './helper.mjs';
import { trialDays, CLEAN_DAYS } from './coach.mjs';
import { day as localDay, instant, isoSeconds, DAY, tz } from './when.mjs';
import { can, ownerHere, peerKind, sessionPerson, signIn, signOut, listPeople, invite, updatePerson, removePerson, homeGateway, setHome, gatewayMac, isTailnet, isPrivateLan } from './people.mjs';
import { AREAS, waitingArea, itemArea, questionArea, reportArea, writeArea } from './areas.mjs';
import { who as nameOf, decide, recentDecisions } from './decisions.mjs';
import { moneyView, moneyTransactions, moneySources, importFile, editMoneyTransaction, reviewMoney, setMoneyBudget, hideMoneyRecurring, editMoneyAccount } from './money.mjs';
import { checkConnections } from './connections.mjs';
import { removeWorktree, tidyWaiting, size as kbSize } from './cleanup.mjs';
import { OLD } from './legacy.mjs';
import { actOnCi, loadCi } from './cicd.mjs';
import { orgChart, pipelineFlow, projectStats, runsByDay, tokensByDay, lifeSeries, historySeries, providerUsage } from './insights.mjs';
import * as Providers from './providers.mjs';

export const PORT = Number(process.env.MARSHAL_PORT || 4100);
const SEND_KINDS = ['build', 'review', 'design', 'plan', 'ask'];
const MAX_BODY = 64 * 1024;
// A money file from the Money page's import can be a few years of transactions.
const BODY_LIMIT = { '/api/money/import': 6 * 1024 * 1024 };

// ---------- HTTP ----------

// The page is built files only: no inline script, no outside fonts, scripts or connections.
const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
  "font-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  "frame-ancestors 'none'"].join('; ');

const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY', 'content-security-policy': CSP, 'referrer-policy': 'no-referrer', ...extra });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};

const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2',
  woff: 'font/woff', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', json: 'application/json' };

const readBody = (req, max = MAX_BODY) => new Promise((resolve, reject) => {
  let size = 0;
  const chunks = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > max) reject(Object.assign(new Error('too large'), { status: 413 }));
    else chunks.push(c);
  });
  req.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text) return resolve({});
    try {
      resolve(JSON.parse(text));
    } catch {
      reject(Object.assign(new Error('bad JSON'), { status: 400 }));
    }
  });
  req.on('error', reject);
});

// A file for the chief comes as it is, not as JSON: read only once the route is known to be his, and never past MAX_UPLOAD.
const CHIEF_UPLOAD = '/api/chief/upload';
const readRaw = (req, max) => new Promise((resolve, reject) => {
  const tooBig = () => Object.assign(new Error('That file is over 20 MB'), { status: 413 });
  if (Number(req.headers['content-length'] || 0) > max) { req.resume(); return reject(tooBig()); }
  let size = 0;
  const chunks = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > max) reject(tooBig());
    else chunks.push(c);
  });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});
const fileName = (v) => { try { return decodeURIComponent(String(v || '')); } catch { return String(v || ''); } };

const nums = (v) => (v === 'all' ? 'all' : Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n)) : []);

// Who may ask what. 'any': anyone signed in. 'owner': him and anyone he made an owner. 'self': the handler checks the
// area of the thing itself (an item, a question, a PR's project). [area, act]: that area, to read, or to act as well.
// A route missing here is the owner's.
const RULES = {
  'GET /api/me': 'any', 'POST /api/signout': 'any', 'GET /api/state': 'any', 'GET /api/life': 'any', 'GET /api/insights': 'any',
  'GET /api/money': ['money'], 'GET /api/money/transactions': ['money'], 'POST /api/money/refresh': ['money', true], 'POST /api/money/import': ['money', true],
  'POST /api/money/transaction': ['money', true], 'POST /api/money/review': ['money', true], 'POST /api/money/budget': ['money', true],
  'POST /api/money/recurring': ['money', true], 'POST /api/money/account': ['money', true],
  'POST /api/prs/merge': 'self', 'POST /api/pipelines/ack': ['work', true], 'POST /api/cleanup': 'owner', 'POST /api/ci': ['work', true], 'POST /api/pipelines/again': ['work', true],
  'GET /api/runs/:id/log': ['work'], 'POST /api/runs/:id/stop': ['work', true], 'POST /api/runs/:id/ack': ['work', true],
  'POST /api/plan/approve': ['work', true], 'POST /api/plan/skip': ['work', true], 'POST /api/plan/edit': ['work', true], 'POST /api/plan/now': ['work', true],
  'POST /api/send': ['work', true], 'POST /api/asks': ['work', true],
  'POST /api/life/item': 'self', 'POST /api/life/question': 'self', 'POST /api/life/picks': 'self', 'POST /api/life/deadlines': 'self',
  'POST /api/life/undo': 'self', 'POST /api/life/coach': ['coach', true], 'POST /api/life/log': ['coach', true],
};
const allowed = (rule = 'owner', person) => rule === 'any' || rule === 'self' || (rule === 'owner' ? person.role === 'owner' : can(person, rule[0], rule[1]));

// Another device names this Mac by its address, its .local name or its Tailscale name, on this port.
const REMOTE_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:local|ts\.net))$/i;
const remoteHost = (host, port) => { const m = /^(.+):(\d+)$/.exec(host); return Boolean(m && Number(m[2]) === port && REMOTE_HOST.test(m[1])); };
const cookieOf = (req, name) => String(req.headers.cookie || '').split(/;\s*/).map((x) => x.split('=')).find(([k]) => k === name)?.[1] || '';
const SESSION = 'marshal_session';
const cookie = (name, v, age) => `${name}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}`;
// Signing out also clears the cookie a phone got before the rename.
const sessionCookie = (v, age) => ({ 'set-cookie': [cookie(SESSION, v, age), ...(age === 0 && OLD.cookie ? [cookie(OLD.cookie, '', 0)] : [])] });
const sessionOf = (req) => cookieOf(req, SESSION) || (OLD.cookie ? cookieOf(req, OLD.cookie) : '');
// The owner on this Mac is named by the setting itself: with none set, no name, not the "the owner" the agents write.
const me = (x) => ({ signedIn: true, name: x.here ? Settings.get('name') : x.name, role: x.role, areas: x.areas, here: Boolean(x.here) });
const defaultPeer = (req) => peerKind(req.socket.remoteAddress, { shared: Settings.get('share.on'), homeGateway: homeGateway() });

// This Mac's browser is him, as before. Another device reaches Marshal only when he shares it, only from his Tailscale
// devices or the home Wi-Fi, and only once it signed in with a link he made. Writes need the X-Marshal header, which another
// website can only send after a CORS preflight (always refused), and must come from the page's own address.
export function createServer(deps) {
  const peerOf = deps.peerOf || defaultPeer;
  const personOf = deps.sessionPerson || sessionPerson;
  const server = http.createServer(async (req, res) => {
    try {
      const port = server.address()?.port;
      const peer = peerOf(req);
      if (!peer) return send(res, 403, { error: 'Marshal is not open to this network' });
      const host = String(req.headers.host || '');
      if (peer === 'local' ? ![`localhost:${port}`, `127.0.0.1:${port}`].includes(host) : !remoteHost(host, port)) return send(res, 403, { error: 'host' });
      if (req.method !== 'GET' && ((req.headers['x-marshal'] !== '1' && !(OLD.header && req.headers[OLD.header] === '1')) || req.headers['sec-fetch-site'] === 'cross-site'
        || (req.headers.origin && req.headers.origin !== `http://${host}`)))
        return send(res, 403, { error: 'refused' });
      const person = peer === 'local' ? ownerHere() : personOf(sessionOf(req));
      const url = new URL(req.url, `http://${host}`);
      const parts = url.pathname.split('/').filter(Boolean);
      const body = req.method === 'GET' || url.pathname === CHIEF_UPLOAD ? {} : await readBody(req, BODY_LIMIT[url.pathname]);
      if (req.method === 'GET' && parts[0] === 'assets') {
        const name = parts.length === 2 ? decodeURIComponent(parts[1]) : '';
        const a = ASSET_NAME.test(name) ? deps.asset(name) : null;
        return a ? send(res, 200, a.body, a.type) : send(res, 404, { error: 'not found' });
      }
      if (req.method === 'GET' && parts[0] !== 'api') return send(res, 200, deps.page(), 'text/html; charset=utf-8');
      const route = `${req.method} /${parts.map((x, i) => ((parts[0] === 'api' && (parts[1] === 'runs' || parts[1] === 'projects') && i === 2) ? ':id' : x)).join('/')}`;
      const id = parts[2];
      if (route === 'POST /api/join') {
        try {
          const j = deps.join(String(body.token ?? ''), String(body.device ?? ''));
          return send(res, 200, { ok: true, person: { name: j.person.name, role: j.person.role, areas: j.person.areas } }, undefined, sessionCookie(j.session, 31_536_000));
        } catch (e) {
          return send(res, 400, { error: String(e.message || e).slice(0, 300) });
        }
      }
      if (!person) return route === 'GET /api/me' ? send(res, 200, { signedIn: false }) : send(res, 401, { error: 'Sign in with the link from Marshal' });
      if (!allowed(RULES[route], person)) return send(res, 403, { error: 'That is not shared with you' });
      const who = person;
      switch (route) {
        case 'GET /api/me': return send(res, 200, me(person));
        case 'POST /api/signout':
          if (person.session) deps.signOut(person.session);
          return send(res, 200, { ok: true }, undefined, sessionCookie('', 0));
        case 'GET /api/chief': return send(res, 200, deps.chief());
        case 'POST /api/chief/send': return send(res, 200, deps.chiefSend(String(body.text ?? ''), Array.isArray(body.files) ? body.files : []) ?? { ok: true });
        case 'POST /api/chief/permission': return send(res, 200, deps.permission(String(body.id ?? ''), String(body.behavior ?? '')) ?? { ok: true });
        case 'POST /api/chief/start': return send(res, 200, deps.chiefStart() ?? { ok: true });
        case 'POST /api/chief/restart': return send(res, 200, deps.chiefRestart() ?? { ok: true });
        case 'POST /api/chief/open': return send(res, 200, deps.chiefOpen() ?? { ok: true });
        case 'GET /api/chief/commands': return send(res, 200, deps.chiefCommands());
        case 'GET /api/chief/step': return send(res, 200, deps.chiefStep(String(url.searchParams.get('id') ?? '')));
        case 'POST /api/chief/mode': return send(res, 200, deps.chiefMode(String(body.mode ?? ''), body.restart === true));
        case 'POST /api/chief/stop': return send(res, 200, deps.chiefStop());
        case 'POST /api/chief/unqueue': return send(res, 200, deps.chiefUnqueue(String(body.id ?? '')));
        case 'POST /api/chief/upload': return send(res, 200, deps.chiefUpload(await readRaw(req, MAX_UPLOAD), fileName(req.headers['x-file-name'])));
        case 'POST /api/prs/merge': return send(res, 200, deps.merge(String(body.url ?? ''), who, { anyway: body.anyway === true }) ?? { ok: true });
        case 'POST /api/prs/merge-all': return send(res, 200, deps.mergeAll(who));
        case 'POST /api/pipelines/ack': return send(res, 200, deps.pipeAck(String(body.url ?? ''), who) ?? { ok: true });
        case 'POST /api/cleanup': return send(res, 200, deps.cleanup(String(body.action ?? ''), who));
        case 'POST /api/ci': return send(res, 200, await deps.ci(String(body.key ?? ''), String(body.choice ?? ''), who));
        case 'POST /api/pipelines/again': return send(res, 200, deps.pipeAgain(String(body.url ?? ''), who));
        case 'GET /api/state': return send(res, 200, deps.state(who));
        case 'GET /api/brief': return send(res, 200, { text: deps.brief() });
        case 'PUT /api/brief': return send(res, 200, deps.setBrief(String(body.text ?? '')) ?? { ok: true });
        case 'GET /api/runs/:id/log': return send(res, 200, { text: deps.log(id) });
        case 'POST /api/runs/:id/stop': return send(res, 200, deps.stop(id) ?? { ok: true });
        case 'POST /api/runs/:id/ack': return send(res, 200, deps.ack(id) ?? { ok: true });
        case 'POST /api/runs/:id/open': return send(res, 200, deps.open(id) ?? { ok: true });
        case 'POST /api/plan/approve': return send(res, 200, await deps.approve(nums(body.nums), who));
        case 'POST /api/plan/skip': return send(res, 200, deps.skip(nums(body.nums), who));
        case 'POST /api/plan/edit': {
          const { n, ...fields } = body;
          return send(res, 200, deps.edit(Number(n), fields));
        }
        case 'POST /api/plan/now': return send(res, 200, deps.planNow());
        case 'POST /api/send': return send(res, 200, await deps.send(body.project, body.kind, String(body.text ?? ''), who));
        case 'POST /api/projects/:id': {
          const key = ['active', 'autopilot', 'autoMerge'].find((k) => k in body);
          if (!key) return send(res, 400, { error: 'say active, autopilot or autoMerge' });
          return send(res, 200, deps.flag(id, key, Boolean(body[key])) ?? { ok: true });
        }
        case 'GET /api/settings': return send(res, 200, await deps.settings());
        case 'GET /api/life': return send(res, 200, await deps.life(who));
        case 'GET /api/insights': return send(res, 200, deps.insights(who));
        case 'GET /api/money': return send(res, 200, deps.money(who));
        case 'GET /api/money/transactions': return send(res, 200, deps.moneyTransactions(Object.fromEntries(url.searchParams), who));
        case 'GET /api/connections': return send(res, 200, await deps.connections(url.searchParams.get('fresh') === '1'));
        case 'GET /api/people': return send(res, 200, deps.people());
        case 'GET /api/activity': return send(res, 200, { list: deps.activity() });
        case 'GET /api/providers': return send(res, 200, await deps.providers());
        default: {
          const fn = { '/api/settings': 'set', '/api/settings/agent': 'setAgent', '/api/settings/grant': 'grant', '/api/settings/delete': 'deleteData',
            '/api/life/item': 'item', '/api/life/question': 'question', '/api/life/run': 'runAgent', '/api/life/undo': 'undo',
            '/api/life/picks': 'picks', '/api/asks': 'ask', '/api/life/deadlines': 'deadlines', '/api/life/coach': 'coachMode', '/api/life/log': 'logDay', '/api/life/reminder': 'reminder',
            '/api/money/refresh': 'moneyRefresh', '/api/money/import': 'moneyImport', '/api/money/transaction': 'moneyTxn', '/api/money/review': 'moneyReview',
            '/api/money/budget': 'moneyBudget', '/api/money/recurring': 'moneyRecurring', '/api/money/account': 'moneyAccount', '/api/people/invite': 'invite', '/api/people/update': 'updatePerson', '/api/people/remove': 'removePerson',
            '/api/people/signout': 'signOutDevice', '/api/people/home': 'setHome', '/api/providers/models': 'providerModels' }[url.pathname];
          if (!fn || req.method !== 'POST') return send(res, 404, { error: 'not found' });
          try {
            return send(res, 200, (await deps[fn](body, who)) ?? { ok: true });
          } catch (e) {
            return send(res, e.status || 400, { error: String(e.message || e).slice(0, 300) });
          }
        }
      }
    } catch (e) {
      return send(res, e.status || 500, { error: String(e.message || e).slice(0, 300) });
    }
  });
  return server;
}

// ---------- what a person he shares Marshal with sees ----------

const forbid = (m = 'That is not shared with you') => Object.assign(new Error(m), { status: 403 });
export const need = (person, area, act = false) => { if (!can(person, area, act)) throw forbid(); };

export function filterState(s, person) {
  if (person.role === 'owner') return s;
  const see = (a) => can(person, a);
  const work = see('work');
  return { ...s, problems: [], budget: null, waiting: (s.waiting || []).filter((w) => see(w.area)), plan: work ? s.plan : null,
    agents: work ? s.agents : { running: [], recent: [] }, pipelines: work ? s.pipelines : [], projects: work ? s.projects : [] };
}

export function filterLife(l, person) {
  if (person.role === 'owner') return l;
  const see = (a) => can(person, a);
  return { ...l, items: l.items.filter((i) => see(itemArea(i))), questions: l.questions.filter((q) => see(questionArea(q))),
    reports: Object.fromEntries(Object.entries(l.reports || {}).filter(([k]) => see(reportArea(k)))),
    coach: see('coach') ? l.coach : [], log: see('coach') ? l.log : [], logDay: see('coach') ? l.logDay : null,
    agenda: see('calendar') ? l.agenda : [], writes: see('calendar') ? (l.writes || []).filter((w) => see(writeArea(w))) : [],
    deadlines: (l.deadlines || []).filter((d) => see(d.area || 'home')), agents: {}, reminders: [] };
}

// ---------- what the console shows and does ----------

const minutesSince = (iso, now) => Math.max(0, Math.round((now - new Date(iso)) / 60_000));
const hexId = (bgId) => (/^[0-9a-f]{6,}$/.test(bgId || '') ? bgId : null);

export function consoleState({ now = new Date(), usage = {}, ceoRunning = false } = {}) {
  const p = paths();
  const state = readJson(p.state, {});
  const runs = readJson(p.runs, []);
  const models = loadModels();
  const running = runs.filter((r) => r.status === 'running');
  const openPrs = state.openPrs || [];
  const life = Life.load();
  return {
    now: zoneTime(now),
    checkedAt: state.updatedAt ? zoneTime(new Date(state.updatedAt)) : null,
    problems: state.errors || [],
    ceoRunning,
    plan: loadPlan(zoneDay(now)),
    waiting: (state.waiting || []).map((w) => ({ ...w, area: waitingArea(w, life) })),
    areas: AREAS,
    agents: {
      running: running.map((r) => ({ id: r.id, project: r.project, kind: r.kind, model: r.model,
        instruction: r.instruction, minutes: minutesSince(r.startedAt, now), stuck: isStuck(r, now),
        canOpen: Boolean(hexId(r.bgId)) })),
      recent: runs.filter((r) => r.endedAt).slice(-20).reverse().map((r) => ({ id: r.id, project: r.project,
        kind: r.kind, model: r.model, status: r.status, summary: r.summary || r.instruction, prUrl: r.prUrl || null,
        ended: zoneTime(new Date(r.endedAt)), acked: Boolean(r.acked) })),
    },
    pipelines: readJson(p.pipelines, []).filter((e) => e.stage !== 'dropped').slice(-40).reverse()
      .map(({ pr, project, number, title, stage, round, verdict, findings, safe, reason, note, checks, mergedBy, mergedAt,
        updatedAt, acked }) => ({ pr, project, number, title, stage, round, verdict: verdict || null, findings: findings || [],
        safe: safe || '', reason: reason || '', note: note || '', checks: checks || null, mergedBy: mergedBy || null,
        mergedAt: mergedAt ? zoneTime(new Date(mergedAt)) : null, updated: zoneTime(new Date(updatedAt)),
        acked: Boolean(acked) })),
    projects: loadProjects().map((x) => ({ id: x.id, name: x.name, kind: x.kind, active: x.active,
      autopilot: x.autopilot, autoMerge: x.autoMerge === true, locked: autoMergeLocked(x.id), repoUrl: x.repo ? `https://github.com/${x.repo}` : null,
      running: running.filter((r) => r.project === x.id).length,
      prs: openPrs.filter((pr) => x.repo && pr.repo === x.repo).map(({ number, title, url, checks, draft }) =>
        ({ number, title, url, checks, draft: Boolean(draft) })),
      lastRun: runs.filter((r) => r.project === x.id).slice(-1).map((r) => ({ status: r.status, kind: r.kind,
        summary: r.summary || r.instruction }))[0] || null })),
    autoMergeOn: readJson(p.config, {}).autoMerge !== false,
    paused: Settings.paused(),
    owner: Settings.get('name'),
    tz: tz(),
    display: { theme: Settings.get('display.theme'), density: Settings.get('display.density'), text: Settings.get('display.text'),
      hideAmounts: Settings.get('display.hideAmounts'), hidePrivate: Settings.get('display.hidePrivate') },
    budget: {
      weekRuns: weekRunCounts(runs, now),
      caps: models.weeklyRunCaps,
      maxParallel: models.maxParallelRuns || 4,
      tokens: Object.fromEntries(Object.entries(usage).filter(([k]) => k !== 'other')
        .map(([k, v]) => [k, Math.round((v.output || 0) / 1000)])),
      ci: state.ci ? { projected: state.ci.projected, over75: state.ci.over75 } : null,
      loginExpires: state.auth?.loginExpiresAt ? zoneTime(new Date(state.auth.loginExpiresAt)) : null,
    },
  };
}

const DIST = join(repoRoot, 'console', 'dist');

// The addresses a phone uses to reach this Mac: the home Wi-Fi one and, with Tailscale, the tailnet one.
// The .local name first: it stays the same when the router hands this Mac a new address, so a phone stays signed in.
const addresses = () => {
  const list = Object.entries(networkInterfaces()).flatMap(([name, l]) => (l || []).filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => ({ address: a.address, kind: name.startsWith('utun') && isTailnet(a.address) ? 'tailnet' : isPrivateLan(a.address) ? 'home' : 'other' })))
    .filter((a) => a.kind !== 'other');
  const local = `${hostname().replace(/\.local$/i, '')}.local`;
  return [...(list.some((a) => a.kind === 'home') && /^[a-z0-9-]+\.local$/i.test(local) ? [{ address: local, kind: 'home', named: true }] : []), ...list];
};

function keepPr(url, choice, who) {
  const e = readJson(paths().pipelines, []).find((x) => x.pr === url);
  decide({ what: `#${e?.number ?? url.split('/').pop()}: ${e?.title || 'pull request'}`, choice, by: nameOf(who), area: 'work',
    project: findProject(loadProjects(), e?.project || '')?.name, url });
}

// What the 5-minute check listed, less what has ended since: a chief alert lasts only while the chief is still in that
// state, and a PR merged or closed on GitHub leaves as soon as the console sees it.
const PR_ITEM = /^(merge|hold|pipe|draft):/;
export function liveWaiting(waiting, { chief, prs, tidy } = {}) {
  const st = chief?.up ? chief.state : null;
  const gone = (w) => {
    const k = w.key || '';
    if (tidy && k.startsWith('tidy:')) return !tidy.includes(k);
    if (chief && /^alert:chief-ok(-again)?:/.test(k)) return st !== 'dialog';
    if (chief && k.startsWith('alert:chief-msg:')) return !(chief.queuedSince && ['ready', 'draft'].includes(st));
    if (chief && k.startsWith('alert:chief:')) return st !== 'unknown';
    return Boolean(w.url && PR_ITEM.test(k) && ['MERGED', 'CLOSED'].includes(prs?.get(w.url)));
  };
  return waiting.filter((w) => !gone(w));
}

// The PRs on Today, looked up on GitHub at most once a minute each while someone has the console open. The lookup runs
// in the background: a page shows what the last one found.
const ghPrState = (url) => new Promise((resolve, reject) => {
  execFile('gh', ['pr', 'view', url, '--json', 'state', '-q', '.state'], { timeout: 20_000 }, (err, out) => (err ? reject(err) : resolve(String(out).trim())));
});
export function prWatcher(lookup = ghPrState, ms = 60_000) {
  const seen = new Map();
  return (urls, now = Date.now()) => {
    for (const url of new Set(urls)) {
      const s = seen.get(url);
      if (s?.busy || (s && now - s.at < ms)) continue;
      seen.set(url, { ...s, busy: true, at: now });
      Promise.resolve().then(() => lookup(url)).then((state) => seen.set(url, { state, at: now }), () => seen.set(url, { state: s?.state, at: now }));
    }
    return new Map([...seen].filter(([, v]) => v.state).map(([u, v]) => [u, v.state]));
  };
}

export function makeDeps({ prView: view = prView, mergePr: merge = mergePr, helper = callHelper, prState = ghPrState, chiefNow = chiefStatus } = {}) {
  const watchPrs = prWatcher(prState);
  const p = paths();
  const readThreadCached = () => readThread();
  let usage = { at: 0, value: {} };
  let ceo = null;
  // Answers that need the helper app are slow. One question is asked at a time, however many pages are open, and once there
  // is an answer it is shown while the next one is fetched.
  const kept = (ms, look) => {
    let [at, value, asking] = [0, null, null];
    const read = () => {
      if (!asking && Date.now() - at > ms) asking = look(value).then((v) => { value = v; at = Date.now(); return v; }).finally(() => { asking = null; });
      return value ? Promise.resolve(value) : asking;
    };
    read.forget = () => { [at, value] = [0, null]; };
    return read;
  };
  const going = new Set();
  const modelLists = new Map();
  // Asking Codex whether it is signed in starts it, so the answer is kept a minute.
  const plans = kept(60_000, async () => Providers.planStatus());
  const connections = kept(60_000, () => checkConnections());
  // What the helper may reach and what is there, for the Settings page.
  const permissions = kept(5 * 60_000, async () => {
    const status = await helper('status', {}, { timeout: 15_000 }).catch((e) => ({ error: e.message })) || {};
    const calendars = status.calendar === 'allowed' || status.reminders === 'allowed' ? await helper('calendars', {}, { timeout: 15_000 }).catch(() => null) : null;
    const mail = status.mail === 'allowed' ? await helper('mail-boxes', {}, { timeout: 60_000 }).catch(() => null) : null;
    return { access: status, calendars, mail: Array.isArray(mail) ? mail.map(({ name, inbox, archive }) => ({ name, inbox, archive })) : null };
  });
  const agenda = kept(120_000, (last) => {
    const from = instant(localDay(), '00:00');
    return helper('events', { from: isoSeconds(from), to: isoSeconds(+from + 2 * DAY) }, { timeout: 20_000 }).catch(() => last || []);
  });
  // Open reminders for the Life page, kept a minute: reading them starts the helper app.
  const openReminders = kept(60_000, (last) => helper('reminders', {}, { timeout: 30_000 }).then((r) => (Array.isArray(r) ? r : last || [])).catch(() => last || []));
  const today = () => zoneDay(new Date());
  const runById = (id) => readJson(p.runs, []).find((r) => r.id === id) || null;
  const start = () => startQueued(today(), { dispatch, max: loadModels().maxParallelRuns || 4,
    weekRuns: weekRunCounts(readJson(p.runs, []), new Date()) });
  return {
    page: () => {
      try {
        return readFileSync(join(DIST, 'index.html'), 'utf8');
      } catch {
        return '<!doctype html><title>Marshal</title><p>The console is not built. Run: cd console && npm ci && npm run build</p>';
      }
    },
    state(who = ownerHere()) {
      if (Date.now() - usage.at > 60_000) {
        try {
          usage = { at: Date.now(), value: weeklyUsage(new Date(Date.now() - 7 * 86_400_000)) };
        } catch { /* keep the last reading */ }
      }
      const s = consoleState({ usage: usage.value, ceoRunning: Boolean(ceo) });
      let chief = null;
      try { chief = chiefStatus(); } catch { /* the 5-minute check's alerts stand */ }
      const tidy = tidyWaiting(readJson(paths().leftovers, []).filter((x) => !x.dismissed)).map((w) => w.key);
      s.waiting = liveWaiting(s.waiting, { chief, tidy, prs: watchPrs(s.waiting.filter((w) => w.url && PR_ITEM.test(w.key)).map((w) => w.url)) });
      return { ...filterState(s, who), me: me(who) };
    },
    approve(n, who = ownerHere()) {
      const r = approveTasks(today(), n, { by: nameOf(who) });
      return { ...r, started: start().map((x) => ({ n: x.n, runId: x.run.id, status: x.run.status })) };
    },
    skip: (n, who = ownerHere()) => ({ skipped: updatePlan(today(), (plan) => skipTasks(plan, n, { by: nameOf(who) })) || [] }),
    edit: (n, fields) => ({ ok: Boolean(updatePlan(today(), (plan) => editTask(plan, n, fields))) }),
    planNow() {
      if (ceo) return { started: false, running: true };
      ceo = spawn(process.execPath, [join(repoRoot, 'bin', 'marshal.mjs'), 'plan', '--now'], { stdio: 'ignore' });
      ceo.on('exit', () => { ceo = null; });
      return { started: true };
    },
    send(projectId, kind, text, who = ownerHere()) {
      const project = findProject(loadProjects(), projectId || '');
      if (!project) throw new Error(`No project ${projectId}`);
      if (who.role !== 'owner' && ownerOnly(project.id)) throw forbid(`Only ${Settings.owner()} sends work to ${project.name}`);
      if (!project.active) throw new Error(`${project.name} is parked`);
      if (!SEND_KINDS.includes(kind)) throw new Error(`Kind must be one of ${SEND_KINDS.join(', ')}`);
      if (!text.trim()) throw new Error('Say what to do');
      const run = dispatch(project, kind, text.trim(), { weekRuns: weekRunCounts(readJson(p.runs, []), new Date()) });
      return { id: run.id, status: run.status, model: run.model, error: run.error || null };
    },
    flag(id, key, value) {
      setFlag(id, key, value);
      return { ok: true };
    },
    stop(id) {
      const run = runById(id);
      if (!run || run.status !== 'running') throw new Error('That run is not running');
      if (hexId(run.bgId)) removeSession(run.bgId);
      updateJson(p.runs, [], (runs) => runs.map((r) => (r.id === id ? { ...r, status: 'stopped',
        endedAt: new Date().toISOString(), summary: 'Stopped from the console; its worktree is kept.' } : r)));
      return { ok: true };
    },
    ack(id) {
      updateJson(p.runs, [], (runs) => runs.map((r) => (r.id === id ? { ...r, acked: true, ackedAt: new Date().toISOString() } : r)));
      return { ok: true };
    },
    open(id) {
      const bgId = hexId(runById(id)?.bgId);
      if (!bgId) throw new Error('No session to open');
      spawnSync('osascript', ['-e', `tell application "Terminal" to do script "claude attach ${bgId}"`,
        '-e', 'tell application "Terminal" to activate']);
      return { ok: true };
    },
    log(id) {
      const bgId = hexId(runById(id)?.bgId);
      if (!bgId) return 'No session for this run.';
      const r = spawnSync('claude', ['logs', bgId], { encoding: 'utf8', timeout: 15_000 });
      return `${r.stdout || ''}${r.stderr || ''}`.split('\n').slice(-200).join('\n') || 'No output yet.';
    },
    chief() {
      const day = today();
      const yesterday = zoneDay(new Date(Date.now() - 86_400_000));
      const file = readThreadCached();
      const status = chiefStatus();
      return { status: { ...status, stale: chiefStale() }, sessionId: file.sessionId, startedAt: file.startedAt, messages: file.messages,
        mode: modeInfo(status), queue: queuedList(),
        // One answered on the phone or in Terminal is gone from the screen, so its card goes too.
        permissions: status.state === 'dialog' ? pendingPermissions() : [],
        reports: [...loadReports(yesterday), ...loadReports(day)].map((r) => ({ ...r, when: zoneTime(new Date(r.at)) })) };
    },
    // His words, and the files he attached here as "Attached: <path>" lines. A message that starts with one of the chief's own
    // slash commands is typed as that command.
    chiefSend(text, files = []) {
      const paths = attachable(files);
      const command = !paths.length && text.trim().startsWith('/') && Boolean(commandOf(text, listCommands({ cwd: readJson(chiefDirs().session, null)?.cwd || null })));
      const full = paths.length ? withFiles(text, paths) : String(text).trim();
      const file = dropMessage(full, new Date(), { command });
      const s = chiefStatus();
      return { ok: true, delivered: s.listening, up: s.up, listening: s.listening, id: file.split('/').pop().replace(/\.json$/, ''), text: full };
    },
    permission: (id, behavior) => answerPermission(id, behavior),
    chiefStart: () => ({ result: sessionUp() }),
    // A fresh chief: the old conversation stays in its transcript; messages still queued go to the new one.
    chiefRestart: () => ({ result: restartChief() }),
    chiefCommands: () => ({ list: listCommands({ cwd: readJson(chiefDirs().session, null)?.cwd || null }) }),
    chiefStep(id) {
      const d = readStep(id);
      if (!d) throw Object.assign(new Error('That step is no longer in the conversation'), { status: 404 });
      return d;
    },
    // Plan mode on a chief that started in another mode takes a restart, and so a new conversation: only when he asked for it.
    chiefMode: (mode, restart) => setMode(mode, { restart: restart ? () => restartChief() : null }),
    chiefStop: () => stopChief(),
    chiefUnqueue: (id) => unqueue(id),
    chiefUpload: (body, name) => saveUpload(body, name),
    chiefOpen() {
      spawnSync('osascript', ['-e', 'tell application "Terminal" to do script "tmux attach -t \'=marshal\'"',
        '-e', 'tell application "Terminal" to activate']);
      return { ok: true };
    },
    // Someone else merges only what Marshal reviewed and put on the list, never a locked or owner-only project, and never
    // one that is red on GitHub.
    merge(url, who = ownerHere(), { anyway = false } = {}) {
      if (who.role !== 'owner') {
        need(who, 'work', true);
        if (anyway) throw forbid(`Only ${Settings.owner()} merges a PR that is red on GitHub`);
        if (!readyToMerge().some((w) => w.url === url)) throw forbid('Marshal has not reviewed that one, so only the owner merges it');
        const pr = (readJson(p.state, {}).openPrs || []).find((x) => x.url === url);
        const project = pr && loadProjects().find((x) => x.repo && x.repo.toLowerCase() === String(pr.repo).toLowerCase());
        if (!project || ownerOnly(project.id)) throw forbid(`Only ${Settings.owner()} merges ${project?.name || 'that one'}`);
      }
      return mergeOne(url, { view, merge, by: nameOf(who), anyway });
    },
    mergeAll: (who = ownerHere()) => mergeReviewed('all', { view, merge, by: nameOf(who) }),
    pipeAgain(url, who = ownerHere()) {
      let changed = false;
      updateJson(p.pipelines, [], (list) => list.map((e) => (e.pr === url && e.stage === 'needs' ? (changed = true, oneMoreRound(e)) : e)));
      updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => !(w.url === url && w.key.startsWith('pipe:'))) }));
      if (changed) keepPr(url, 'one more round', who);
      return { ok: true };
    },
    // His finished worktrees (cleanup.mjs): to the Trash after one more check each, or kept and off Today.
    cleanup(action, who = ownerHere()) {
      if (!['trash', 'keep'].includes(action)) return { error: 'unknown action' };
      const list = readJson(paths().leftovers, []);
      const ask = list.filter((x) => x.verdict === 'ask' && !x.dismissed);
      const moved = action === 'trash' ? ask.filter((x) => removeWorktree(x)) : [];
      writeJson(paths().leftovers, list.filter((x) => !moved.includes(x)).map((x) => (!ask.includes(x) ? x
        : action === 'keep' ? { ...x, dismissed: true } : { ...x, verdict: 'keep', why: 'changed since the check' })));
      updateJson(paths().state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => !String(w.key).startsWith('tidy:')) }));
      const kb = (xs) => kbSize(xs.reduce((n, x) => n + (x.kb || 0), 0));
      if (ask.length) decide({ what: `Finished worktrees: ${ask.length}, ${kb(ask)}`, by: nameOf(who), area: 'work',
        choice: action === 'trash' ? `moved ${moved.length} to the Trash` : 'kept' });
      return { ok: true, moved: moved.length, freed: kb(moved), kept: ask.length - moved.length };
    },
    // A failed CI run on Today: fix it, run it here, run it again on GitHub (his alone: it uses Actions minutes), or leave it.
    async ci(key, choice, who = ownerHere()) {
      const f = loadCi().failures.find((x) => x.key === key);
      if (f && who.role !== 'owner' && (choice === 'Run again on GitHub' || ownerOnly(f.project))) throw forbid(`Only ${Settings.owner()} does that`);
      return actOnCi(key, choice, { who: nameOf(who) });
    },
    pipeAck(url, who = ownerHere()) {
      let changed = false;
      updateJson(p.pipelines, [], (list) => list.map((e) => (e.pr === url ? (changed ||= !e.acked, { ...e, acked: true }) : e)));
      updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => !(w.url === url && /^(pipe|hold|draft):/.test(w.key))) }));
      if (changed) keepPr(url, 'left alone', who);
      return { ok: true };
    },
    asset(name) {
      const ext = name.split('.').pop();
      if (!TYPES[ext]) return null;
      try {
        return { type: TYPES[ext], body: readFileSync(join(DIST, 'assets', name)) };
      } catch {
        return null;
      }
    },
    async settings() {
      const l = Life.load();
      const live = readJson(p.config, {}).coachLive;
      return { schema: Settings.SCHEMA, values: Settings.values(), agents: Settings.agents().map((a) => ({ ...a, last: l.slots[a.id] || null,
        running: going.has(a.id), runnable: RUNNABLE.includes(a.id) })), ...(await permissions()), helper: helperReady(),
        coach: { live: live === true, held: live === false, clean: trialDays(l.coach), need: CLEAN_DAYS } };
    },
    set({ key, value }) {
      return { value: Settings.set(String(key), value) };
    },
    setAgent: ({ id, change }) => Settings.setAgent(String(id), change),
    async grant() {
      const r = await helper('grant', {}, { timeout: 10 * 60_000 });
      permissions.forget();
      return r;
    },
    deleteData: ({ what }) => Life.deleteData(what),
    activity: () => activity(300),
    // Other companies' models: each key connected or not, each subscription installed and signed in or not, and how to
    // set either up. Never a key or a sign-in.
    providers: async () => ({ providers: Providers.status(), plans: await plans(), okAgents: [...Settings.PROVIDER_OK], cheap: Settings.get('cheap') }),
    // The chat models a connected key can use. A good list is kept an hour; a failure is an answer, not an error.
    async providerModels({ provider }) {
      const id = String(provider ?? '');
      if (!Object.hasOwn(Providers.PROVIDERS, id) && !Object.hasOwn(Providers.PLANS, id)) return { ok: false, error: `No such provider: ${id.slice(0, 40)}` };
      const hit = modelLists.get(id);
      if (hit && Date.now() - hit.at < 3_600_000) return { ok: true, models: hit.models };
      try {
        const models = await Providers.listModels(id);
        modelLists.set(id, { at: Date.now(), models });
        return { ok: true, models };
      } catch (e) {
        return { ok: false, error: String(e.message || e).slice(0, 300) };
      }
    },
    async life(who = ownerHere()) {
      const l = Life.load();
      // Every open item, however old, and the last hundred finished ones.
      const ended = new Set(l.items.filter((i) => i.status !== 'open').slice(0, -100).map((i) => i.id));
      return filterLife({ today: localDay(), logDay: Life.logDayFor(), items: l.items.filter((i) => !ended.has(i.id)).reverse().map((i) => ({ ...i, area: itemArea(i) })),
        questions: l.questions.slice(-40).reverse().map((q) => ({ ...q, tag: questionArea(q) })), writes: l.writes.slice(-40).reverse(),
        reports: l.reports, coach: l.coach.slice(-9).reverse(), log: l.log.slice(-14).reverse(), agenda: Settings.get('privacy.calendar') ? await agenda() : [], deadlines: loadDeadlines(),
        decisions: who.role === 'owner' ? recentDecisions(30) : [],
        remindersOn: Boolean(Settings.get('privacy.reminders')), reminders: who.role === 'owner' && Settings.get('privacy.reminders') ? await openReminders() : [],
        agents: Object.fromEntries(Settings.agents().map((a) => [a.id, { name: a.name, enabled: a.enabled, last: l.slots[a.id] || null, running: going.has(a.id) }])) }, who);
    },
    // Ticks a reminder done in the Reminders app, or open again (completed: false). Only the owner; not in RULES.
    async reminder({ id, completed }) {
      if (!Settings.get('privacy.reminders')) throw new Error('Reminders is off in Settings > Privacy');
      const ref = String(id ?? '').slice(0, 300);
      if (!ref) throw new Error('Which reminder?');
      const r = await helper('complete-reminder', { id: ref, completed: completed !== false }, { timeout: 20_000 });
      openReminders.forget();
      return { ok: true, reminder: r };
    },
    async item({ id, action, until, text }, who = ownerHere()) {
      const i = Life.getItem(String(id));
      if (!i) throw new Error('That item is gone');
      need(who, itemArea(i), true);
      const by = nameOf(who);
      const list = () => updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => w.key !== `life:${id}`) }));
      switch (action) {
        case 'done': case 'dismissed': Life.setItem(id, action, {}, { by }); list(); return { ok: true };
        case 'reopen': Life.setItem(id, 'open', { snooze: null }, { by }); return { ok: true };
        case 'snooze': Life.snoozeItem(id, until, { by }); list(); return { ok: true };
        case 'remind': {
          const w = await Life.remind({ title: i.title, due: i.due || until || localDay(), notes: i.why, from: i.source, asked: true }, { helper });
          if (!w) throw new Error('Writing to Reminders is off in Settings');
          Life.setItem(id, i.status, { write: w.id });
          return { ok: true };
        }
        case 'draft': return { draft: await draftReply(id, text, { helper }) };
        case 'openMail': return helper('mail-open', { items: [i.mail || {}] });
        case 'openDraft': return helper('mail-draft', { items: [i.mail || {}], text: String(text || i.draft || '') });
        default: throw new Error('Marshal cannot do that with an item');
      }
    },
    // Something an agent needs from him: his answer, "I did it", or "no". The next check sends it back to the project.
    ask({ key, how, answer }, who = ownerHere()) {
      settle(String(key), { how: String(how), answer, by: nameOf(who) });
      updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => w.key !== key) }));
      return { ok: true };
    },
    picks(_, who = ownerHere()) {
      const only = (q) => can(who, questionArea(q), true);
      const ids = new Set(Life.load().questions.filter((q) => !q.answer && only(q)).map((q) => `ask:${q.id}`));
      const taken = Life.takePicks({ by: nameOf(who), only });
      updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => !ids.has(w.key)) }));
      return { taken };
    },
    question({ id, answer }, who = ownerHere()) {
      const q = Life.load().questions.find((x) => x.id === String(id));
      if (q) need(who, questionArea(q), true);
      Life.answerQuestion(String(id), answer, { by: nameOf(who) });
      updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => w.key !== `ask:${id}`) }));
      return { ok: true };
    },
    runAgent({ id }) {
      if (!RUNNABLE.includes(id)) throw new Error('That agent cannot be started here');
      if (Settings.paused()) throw new Error('Marshal is paused. Turn it back on in Settings');
      if (going.has(id)) throw new Error('It is already running');
      going.add(id);
      runSpecialist(id, { helper }).catch(() => {}).finally(() => going.delete(id));
      return { started: true };
    },
    logDay: (entry) => ({ row: Life.logDay(entry || {}) }),
    undo({ id }, who = ownerHere()) {
      const w = Life.load().writes.find((x) => x.id === String(id));
      if (w) { need(who, 'calendar', true); need(who, writeArea(w), true); }
      return Life.undo(String(id), { helper });
    },
    // Someone he shares Marshal with changes only the deadlines of their own areas; the rest stay as they are.
    deadlines({ list }, who = ownerHere()) {
      const sent = Array.isArray(list) ? list : [];
      if (who.role === 'owner') return { list: saveDeadlines(sent) };
      const mine = (d) => can(who, d.area || 'home', true);
      if (who.role !== 'manager' || sent.some((d) => !mine(d))) throw forbid();
      return { list: saveDeadlines([...loadDeadlines().filter((d) => !mine(d)), ...sent]).filter((d) => can(who, d.area || 'home')) };
    },
    // The Money page: the ledger's views, the sources, and the last snapshot. The weekly report and whether the Copilot
    // route is running come along.
    money: () => ({ ...moneyView(), report: Life.load().reports.money || null, running: going.has('balances') }),
    moneyTransactions: (q) => moneyTransactions(q),
    moneyRefresh() {
      if (!Settings.get('privacy.money')) throw new Error('Money is off in Settings > Privacy');
      if (!moneySources().includes('copilot')) throw new Error('Copilot Money is not one of the sources: sync from the Claude app, or import a file');
      return this.runAgent({ id: 'balances' });
    },
    // A money file: {text, name} (any format Marshal reads), or {csv} as before.
    moneyImport({ csv, text, name }) {
      if (!Settings.get('privacy.money')) throw new Error('Money is off in Settings > Privacy');
      const t = typeof text === 'string' ? text : csv;
      if (typeof t !== 'string' || !t.trim() || t.length > 5_000_000) throw new Error('Choose a file under 5 MB');
      return { ok: true, ...importFile(t, typeof name === 'string' && name ? name : 'import.csv') };
    },
    moneyTxn: (b) => editMoneyTransaction(b),
    moneyReview: (b) => reviewMoney(b),
    moneyBudget: (b) => setMoneyBudget(b),
    moneyRecurring: (b) => hideMoneyRecurring(b),
    moneyAccount: (b) => editMoneyAccount(b),
    // Everything Marshal talks to, for Settings > Connections. Kept a minute: listing Claude's connectors takes a few seconds.
    connections: (fresh) => {
      if (fresh) connections.forget();
      return connections().then((list) => ({ list, at: new Date().toISOString() }));
    },
    // The map and the graphs. Work parts for those who see work, his evenings for those who see the coach, money trends
    // for those who see money, and the budget and the life agents only for the owner.
    insights(who = ownerHere()) {
      const now = new Date();
      const owner = who.role === 'owner';
      const runs = readJson(p.runs, []);
      const pipelines = readJson(p.pipelines, []);
      const history = readJson(p.history, {});
      const out = {};
      if (can(who, 'work')) {
        const s = readJson(p.state, {});
        const ci = loadCi();
        const projects = loadProjects().map((x) => ({ ...x, locked: autoMergeLocked(x.id) }));
        const kinds = loadModels().kinds || {};
        const c = chiefNow();
        const org = orgChart({ owner: Settings.get('name') || '', projects, runs, pipelines, agents: Settings.agents(), slots: Life.load().slots || {},
          chief: c, models: { plan: kinds.plan, chief: 'opus' }, planAt: Settings.get('plan.time'), checkedAt: s.updatedAt || null,
          updatedAt: Number.isFinite(readJson(join(p.home, 'update.json'), {}).at) ? new Date(readJson(join(p.home, 'update.json'), {}).at).toISOString() : null,
          watching: Object.keys(ci.watch || {}).length, failures: (ci.failures || []).filter((f) => f.state === 'open').length, now });
        out.org = owner ? org : { ...org, branches: org.branches.filter((b) => b.id !== 'life') };
        out.flow = pipelineFlow({ pipelines, runs, failures: ci.failures || [], now });
        out.projects = projectStats({ pipelines, projects, now });
      }
      if (owner) out.budget = { runs: runsByDay(runs, now, 30), tokens: tokensByDay(readJson(p.usageCache, {}), now, 7), ci: historySeries(history, now, 30, 'ciProjected'), ciFree: 2000,
        providers: providerUsage(activity(5000), now, 7) };
      if (can(who, 'coach')) out.life = lifeSeries(Life.load().log || [], now, 30);
      if (can(who, 'money')) out.money = { netWorth: historySeries(history, now, 60, 'netWorth'), spent: historySeries(history, now, 60, 'spent') };
      return out;
    },
    people: () => ({ people: listPeople(), share: Settings.get('share.on'), port: PORT, addresses: addresses(),
      home: { set: Boolean(homeGateway()), here: Boolean(homeGateway()) && gatewayMac() === homeGateway() } }),
    invite: ({ id, name, role, areas }) => {
      const r = invite({ id: id ? String(id) : undefined, name, role, areas });
      return { person: r.person, token: r.token };
    },
    updatePerson: ({ id, name, role, areas }) => updatePerson(String(id), { name, role, areas }),
    removePerson: ({ id }) => removePerson(String(id)),
    signOutDevice: ({ session }) => signOut(String(session)),
    setHome: () => setHome(),
    join: (token, device) => signIn(token, device),
    signOut: (session) => signOut(session),
    coachMode({ live }) {
      updateJson(p.config, {}, (c) => { const n = { ...c, coachLive: live };
        // Back to the trial: the clean days are counted from now, so it does not take over again at once.
        if (typeof live !== 'boolean') { delete n.coachLive; n.coachTrialSince = new Date().toISOString(); }
        return n; });
      return { ok: true };
    },
    brief: () => readBrief(),
    setBrief(text) {
      mkdirSync(dirname(p.brief), { recursive: true });
      writeFileSync(p.brief, text.slice(0, 20_000));
      return { ok: true };
    },
  };
}

// Plugged in, the Mac would idle to sleep and miss the morning; caffeinate -s holds it only on power.
function keepAwake() {
  let child = null;
  const look = () => {
    const want = Settings.get('keepAwake');
    if (want && !child) {
      child = spawn('caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' });
      child.on('exit', () => { child = null; });
      child.on('error', () => { child = null; });
    } else if (!want && child) child.kill();
  };
  look();
  setInterval(look, 30_000).unref();
}

export function serve(port = PORT) {
  keepAwake();
  // His console messages go into the chief as soon as it is idle.
  setInterval(() => { try { if (queuedMessages()) deliver(); } catch (e) { console.log(`message not delivered: ${e.message}`); } }, 1000).unref();
  const server = createServer(makeDeps());
  // Shared, it listens on every network this Mac is on, and the request check above lets in only his Tailscale devices
  // and the home Wi-Fi. Not shared, only this Mac can connect at all.
  let host = null;
  const bind = () => {
    const want = Settings.get('share.on') ? '0.0.0.0' : '127.0.0.1';
    if (want === host) return;
    const listen = () => server.listen(port, want, () => console.log(`Marshal console on http://localhost:${port}${want === '0.0.0.0' ? ', shared' : ''}`));
    if (host) {
      server.close(listen);
      server.closeAllConnections();
    } else listen();
    host = want;
  };
  bind();
  setInterval(bind, 5000).unref();
  return server;
}
