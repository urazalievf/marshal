import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { paths } from './paths.mjs';
import { readJson, updateJson } from './store.mjs';
import { AREA_IDS, HOUSEHOLD, SYSTEM } from './areas.mjs';
import { owner } from './settings.mjs';

// The people he shares Marshal with. On this Mac he is the owner without signing in. Anyone else, his own phone included, signs
// in once with a link he makes in Settings; the link works one time for a day, and the device keeps a session until he
// removes it. No passwords exist, so none can leak or be guessed.

const file = () => join(paths().home, 'people.json');
const EMPTY = { people: [], invites: [], sessions: [], home: null };
const load = () => ({ ...EMPTY, ...readJson(file(), {}) });
const save = (fn) => updateJson(file(), {}, (x) => { const d = { ...structuredClone(EMPTY), ...x }; fn(d); return d; });
const hash = (t) => createHash('sha256').update(String(t)).digest('hex');
const INVITE_MS = 24 * 3_600_000;
const ROLES = ['owner', 'manager', 'viewer'];

export const ownerHere = () => ({ id: 'owner', name: owner(), role: 'owner', areas: [...AREA_IDS], here: true });

const cleanPerson = ({ name, role, areas }) => {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!n) throw new Error('Give a name');
  if (!ROLES.includes(role)) throw new Error('Role is owner, manager or viewer');
  const a = role === 'owner' ? [...AREA_IDS] : [...new Set((Array.isArray(areas) ? areas : HOUSEHOLD).filter((x) => AREA_IDS.includes(x)))];
  return { name: n, role, areas: a };
};

export const listPeople = (now = new Date()) => {
  const d = load();
  return d.people.map((p) => ({ ...p, devices: d.sessions.filter((s) => s.person === p.id).map(({ id, device, createdAt, lastAt }) => ({ id, device, createdAt, lastAt })),
    invited: d.invites.some((i) => i.person === p.id && new Date(i.expires) > now) }));
};

// A new person, or a new link for one already there (a new phone).
export function invite({ id, ...fields }, now = new Date()) {
  const token = randomBytes(24).toString('base64url');
  let person;
  save((d) => {
    person = id ? d.people.find((p) => p.id === id) : null;
    if (id && !person) throw new Error('That person is gone');
    if (!person) {
      person = { id: randomBytes(4).toString('hex'), ...cleanPerson(fields), createdAt: now.toISOString() };
      d.people.push(person);
    }
    d.invites = [...d.invites.filter((i) => new Date(i.expires) > now && i.person !== person.id), { hash: hash(token), person: person.id, expires: new Date(+now + INVITE_MS).toISOString() }];
  });
  return { person, token };
}

export function signIn(token, device = '', now = new Date()) {
  const session = randomBytes(32).toString('base64url');
  let person;
  save((d) => {
    const inv = d.invites.find((i) => i.hash === hash(token) && new Date(i.expires) > now);
    if (!inv) throw new Error('That link was used already or is too old. Ask for a new one');
    person = d.people.find((p) => p.id === inv.person);
    d.invites = d.invites.filter((i) => i !== inv);
    if (!person) throw new Error('That person is gone');
    d.sessions.push({ id: randomBytes(4).toString('hex'), hash: hash(session), person: person.id, device: String(device).slice(0, 80), createdAt: now.toISOString(), lastAt: now.toISOString() });
  });
  return { session, person };
}

export function sessionPerson(session, now = new Date()) {
  if (!session) return null;
  const d = load();
  const s = d.sessions.find((x) => x.hash === hash(session));
  const p = s && d.people.find((x) => x.id === s.person);
  if (!p) return null;
  if (now - new Date(s.lastAt) > 10 * 60_000) save((x) => { const y = x.sessions.find((z) => z.id === s.id); if (y) y.lastAt = now.toISOString(); });
  return { ...p, session: s.id };
}

export function updatePerson(id, fields) {
  let out;
  save((d) => {
    const p = d.people.find((x) => x.id === id);
    if (!p) throw new Error('That person is gone');
    const role = fields.role ?? p.role;
    // An owner made a manager or viewer starts from the household, not from every area.
    const areas = fields.areas ?? (p.role === 'owner' && role !== 'owner' ? HOUSEHOLD : p.areas);
    Object.assign(p, cleanPerson({ name: fields.name ?? p.name, role, areas }));
    out = p;
  });
  return out;
}
export const removePerson = (id) => save((d) => {
  d.people = d.people.filter((p) => p.id !== id);
  d.sessions = d.sessions.filter((s) => s.person !== id);
  d.invites = d.invites.filter((i) => i.person !== id);
});
export const signOut = (sessionId) => save((d) => { d.sessions = d.sessions.filter((s) => s.id !== sessionId); });

// What a person may do. Owner: everything. Others: their areas, to read; to act as well when they manage. The chief,
// settings, sharing and Marshal's own alerts stay with owners.
export function can(person, area, act = false) {
  if (!person) return false;
  if (person.role === 'owner') return true;
  if (area === SYSTEM || !person.areas.includes(area)) return false;
  return !act || person.role === 'manager';
}

// ---------- which networks may reach the console ----------

const v4 = (a) => String(a || '').replace(/^::ffff:/, '');
const octets = (a) => v4(a).split('.').map(Number);
export const isLoopback = (a) => ['127.0.0.1', '::1'].includes(v4(a)) || v4(a).startsWith('127.');
// Tailscale gives every device an address in 100.64.0.0/10, reachable only by devices signed in to his tailnet.
export const isTailnet = (a) => { const [x, y] = octets(a); return x === 100 && y >= 64 && y <= 127; };
export const isPrivateLan = (a) => { const [x, y] = octets(a); return x === 10 || (x === 192 && y === 168) || (x === 172 && y >= 16 && y <= 31); };

// The router this Mac goes through now. A MacBook on café Wi-Fi has another one, so the console is not open there.
let gw = { at: 0, mac: null };
export function gatewayMac(run = spawnSync, now = Date.now()) {
  if (now - gw.at < 30_000) return gw.mac;
  const ip = /gateway:\s*(\S+)/.exec(run('route', ['-n', 'get', 'default'], { encoding: 'utf8' }).stdout || '')?.[1];
  const mac = ip ? /at ([0-9a-f:]{11,17}) /i.exec(run('arp', ['-n', ip], { encoding: 'utf8' }).stdout || '')?.[1]?.toLowerCase() : null;
  gw = { at: now, mac: mac || null };
  return gw.mac;
}

// The home Wi-Fi is known by its router's hardware address, recorded when he says "this is home".
export const homeGateway = () => load().home?.mac || null;
export function setHome(mac = gatewayMac(spawnSync, 0), now = new Date()) {
  if (!mac) throw new Error('Marshal cannot see this network\'s router. Are you on Wi-Fi?');
  save((d) => { d.home = { mac, at: now.toISOString() }; });
  return { ok: true };
}

// Tailscale's own interface (utun) has the 100.x address. A carrier hotspot can hand out 100.x too, on en0: not his tailnet.
export const onTailnet = (ifaces = networkInterfaces()) => Object.entries(ifaces)
  .some(([name, list]) => name.startsWith('utun') && (list || []).some((a) => a.family === 'IPv4' && isTailnet(a.address)));

// local: this Mac. tailnet: his Tailscale devices. home: a device on the home Wi-Fi he opened Marshal on. null: nobody else.
export function peerKind(addr, { shared, homeGateway, gateway = () => gatewayMac(), tailnet = () => onTailnet() }) {
  if (isLoopback(addr)) return 'local';
  if (!shared) return null;
  if (isTailnet(addr)) return tailnet() ? 'tailnet' : null;
  if (isPrivateLan(addr) && homeGateway && gateway() === homeGateway) return 'home';
  return null;
}
