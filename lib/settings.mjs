import { paths } from './paths.mjs';
import { readJson, updateJson } from './store.mjs';
import { clock } from './when.mjs';
import { canDo, parseChoice, providerName, whyNot } from './providers.mjs';

// Every setting Marshal has, in one list: the console draws its Settings page from it, and nothing outside it can be set.
// Values live in MARSHAL_HOME/config.json next to the older ones, so the rest of Marshal reads the same file.

const TIERS = ['haiku', 'sonnet', 'opus', 'fable'];
// The agents that work without connector tools, so they can also run on a model from another company
// ("<provider>:<model>", see providers.mjs), with a key or on a subscription that can do that job. The rest need
// Claude's connectors, and project runs are Claude Code.
export const PROVIDER_OK = new Set(['planner', 'mail', 'career']);
const ROUTES = [{ value: 'cheap', label: 'Haiku, or your local model' }, { value: 'opus', label: 'Opus' }, { value: 'fable', label: 'Fable, then Opus at the cap (reviews and checks: Sonnet)' }];
const SIGNIN = [{ value: 'subscription', label: 'Claude subscription' }, { value: 'api', label: 'API key in Keychain' }];
const bool = (key, section, label, help, def = true) => ({ key, section, label, help, type: 'bool', def });
const num = (key, section, label, help, def, min, max) => ({ key, section, label, help, type: 'number', def, min, max });
const time = (key, section, label, help, def) => ({ key, section, label, help, type: 'time', def });
const pick = (key, section, label, help, def, options, more = {}) => ({ key, section, label, help, type: 'select', def,
  options: options.map((o) => (typeof o === 'string' ? { value: o, label: o[0].toUpperCase() + o.slice(1) } : o)), ...more });
const text = (key, section, label, help, def = '', max = 200) => ({ key, section, label, help, type: 'text', def, max });
const list = (key, section, label, help, more = {}) => ({ key, section, label, help, type: 'list', def: [], ...more });

export const SCHEMA = [
  bool('general.paused', 'general', 'Pause everything', 'No agent starts and no model is called. You can still look around and change settings.', false),
  text('name', 'general', 'Your name', 'What the agents call you.', ''),
  time('plan.time', 'general', 'Morning plan', 'When the planner lines up the day.', '06:30'),
  pick('detail', 'general', 'How much to read', 'For pings, reports, questions and the lists here. The long version is always one click away.', 'short',
    [{ value: 'short', label: 'One line each' }, { value: 'normal', label: 'A bit more' }, { value: 'full', label: 'Everything' }]),
  bool('plan.auto', 'general', 'Start the plan\'s small tasks without asking', 'Building and planning tasks start at once and you can stop any of them. Each still ends in a reviewed pull request. Design and big reviews still ask.', false),
  bool('asks.auto', 'general', 'Take the agent\'s own pick after a day', 'Only for questions you left open that are easy to undo. The evening report lists what was picked.', false),
  num('plan.maxQuestions', 'general', 'Questions a day', 'The most decisions the planner may ask you for in one morning.', 3, 0, 5),
  time('eveningAt', 'general', 'Evening report', 'What got done, what needs you.', '18:00'),
  bool('keepAwake', 'general', 'Keep this Mac awake while plugged in', 'Otherwise plans and coach messages can come late. The screen still turns off, and closing the lid still sleeps it.'),
  text('coach.sheetId', 'general', 'Coach sheet', 'The id of a Google Sheet with Plan, Feed and Log tabs. Empty: the coach works from your calendar, reminders and its own log.'),
  bool('coach.sheetLog', 'general', 'Copy the evening log to the Coach sheet', 'Your answers to the evening check are kept in Marshal. Once the day is over they are added as a row to the Log tab, unless that day already has one.'),
  bool('selfUpdate', 'general', 'Update Marshal after you merge its PRs', 'Takes merged Marshal code live within the hour.'),
  bool('vault.decisions', 'general', 'Keep decisions in the vault', 'Every answer, approval, merge and drop, with who made it and a tag per area, is added to Projects/Marshal/decisions.md in your notes folder. Mail is named by sender\'s domain only.'),
  bool('share.on', 'sharing', 'Open Marshal to your phone and family', 'On your home Wi-Fi, and anywhere through Tailscale once it is on this Mac. Everyone signs in with a link you make below. Off: only this Mac.', false),
  pick('money.source', 'privacy', 'Money page numbers from', 'The one source Marshal used before several could be on at once. Money sources starts from it until you set that.', 'copilot',
    [{ value: 'claude', label: 'Claude Personal Finance' }, { value: 'copilot', label: 'Copilot Money' }, { value: 'csv', label: 'CSV files from your bank' }]),
  list('money.sources', 'privacy', 'Money sources', 'Any of them at once: an account two sources both show is kept once, and so is each purchase. Copilot Money: read by a small model twice a day. Claude app: Personal Finance sends your banks when you say "Sync my money to Marshal" there (marshal money connect first). Files from Monarch, YNAB, Mint, Copilot or your bank can be imported any time.',
    { options: [{ value: 'copilot', label: 'Copilot Money' }, { value: 'claude', label: 'Claude app Personal Finance' }],
      derive: (cfg) => ({ copilot: ['copilot'], claude: ['claude'] })[at(cfg, 'money.source') ?? 'copilot'] || [] }),

  bool('notify.telegram', 'notifications', 'Telegram', 'Messages from your Telegram bot.'),
  bool('notify.macos', 'notifications', 'macOS notifications', 'Banners on this Mac.'),
  bool('notify.needs', 'notifications', 'Things that need you', 'Blocked agents, bills due soon, sign-ins.'),
  pick('notify.mode', 'notifications', 'When to tell you', 'Sign-ins, things due by tomorrow and a chief that waits for your OK always come at once.', 'digest',
    [{ value: 'digest', label: 'Once a day, and in the evening report' }, { value: 'now', label: 'Each one at once' }]),
  time('notify.digestAt', 'notifications', 'Once a day at', '', '13:00'),
  bool('notify.plan', 'notifications', 'Morning plan and questions', ''),
  bool('notify.evening', 'notifications', 'Evening report', ''),
  bool('notify.coach', 'notifications', 'Coach messages', 'Only once the coach is live.'),
  bool('notify.private', 'notifications', 'Private text in pings', 'Off: questions about money, career, health and family, and what the money and career agents found, go out as a count only. Mail and deadline items and coach messages are sent in full.', false),
  bool('quiet.on', 'notifications', 'Quiet hours', 'Pings and coach messages wait until quiet hours end. The morning plan and the evening report still come at the times you set.'),
  time('quiet.from', 'notifications', 'Quiet from', '', '22:30'),
  time('quiet.to', 'notifications', 'Quiet until', '', '06:30'),

  bool('privacy.mail', 'privacy', 'Mail', 'Read new mail from the Mail app.'),
  bool('privacy.mailText', 'privacy', 'Mail text', 'Off: only sender and subject go to the model that reads your mail, and Marshal cannot draft answers. Sign-in codes and password resets are always dropped first.'),
  bool('privacy.mailArchive', 'privacy', 'Archived mail too', 'Also read mail you already filed: All Mail in Gmail, Archive in iCloud. Off: only what is still in an inbox.'),
  bool('privacy.calendar', 'privacy', 'Calendar', 'Read your calendars for the coach and the planner.'),
  bool('privacy.reminders', 'privacy', 'Reminders', 'Read open reminders.'),
  bool('privacy.money', 'privacy', 'Money', 'Read-only: Copilot Money, Personal Finance in the Claude app, CSV files and the read tools you add.'),
  bool('privacy.career', 'privacy', 'Work and career notes', ''),
  bool('privacy.contracts', 'privacy', 'Employment contracts and secret work notes', 'Notes ending in .secret under your Work folder.'),
  bool('privacy.health', 'privacy', 'Health notes', ''),
  bool('privacy.immigration', 'privacy', 'Immigration notes', ''),
  bool('privacy.finance', 'privacy', 'Finance notes', ''),
  num('privacy.keepDays', 'privacy', 'Keep life data for', 'Days before finished items, coach messages and the activity log are deleted.', 90, 7, 730),
  list('privacy.mailAccountsOff', 'privacy', 'Mail accounts to leave out', 'Account names as Mail shows them.'),
  list('mail.skipSenders', 'privacy', 'Senders to never read', 'Addresses or domains, like hr@company.com or company.com.'),

  pick('calendar.mode', 'calendar', 'Reminders and time blocks', 'Marshal can undo anything it added. It never touches repeating events or events with other people.', 'direct',
    [{ value: 'direct', label: 'Add them directly' }, { value: 'ask', label: 'Only when I click Add' }, { value: 'off', label: 'Never write' }]),
  text('calendar.name', 'calendar', 'Calendar to write in', 'Empty: your default calendar.'),
  text('calendar.list', 'calendar', 'Reminders list to write in', 'Empty: your default list.'),
  time('calendar.remindAt', 'calendar', 'Remind me at', 'For bills and deadlines that have a day but no time.', '09:00'),
  num('calendar.mailWritesPerDay', 'calendar', 'Reminders from mail, per day', 'A limit, so a flood of mail cannot fill your lists.', 6, 0, 30),

  num('caps.fable', 'models', 'Fable project runs a week', 'After this, reviews and PR checks use Sonnet; design and plans use Opus.', 10, 0, 100),
  num('caps.opus', 'models', 'Opus project runs a week', 'Automatic work stops here.', 25, 0, 300),
  num('maxParallelRuns', 'models', 'Agents at once', '', 4, 1, 10),
  num('autoCaps.perProject', 'models', 'Automatic runs a day, per project', '', 3, 0, 20),
  num('autoCaps.total', 'models', 'Automatic runs a day, all projects', '', 8, 0, 50),
  ...[['build', 'Building'], ['ask', 'Questions'], ['fix', 'Fixing review findings'], ['review', 'Project reviews'], ['design', 'Design'],
    ['plan', 'Planning'], ['check', 'Checking a PR before it merges'], ['triage', 'Sorting the inbox']]
    .map(([k, label]) => pick(`kinds.${k}`, 'models', label, '', { build: 'opus', ask: 'opus', fix: 'opus', triage: 'cheap' }[k] || 'fable', ROUTES)),
  ...TIERS.map((t) => pick(`auth.byTier.${t}`, 'models', `${t[0].toUpperCase()}${t.slice(1)} signs in with`,
    t === 'haiku' ? 'API use is billed to your Claude Console account.' : '', 'subscription', SIGNIN)),
  pick('cheap', 'models', 'Quick jobs', 'Sorting your notes inbox and short status lines. Another company\'s model needs its key in your Keychain or its sign-in in Terminal; if it does not answer, Haiku does the job.', 'auto',
    [{ value: 'auto', label: 'Your local model when it is on, else Haiku' }, { value: 'haiku', label: 'Haiku' }], { providers: true, job: 'quick' }),
  bool('local.enabled', 'models', 'Use a local model for sorting', 'Through Ollama on this Mac.', false),
  text('local.model', 'models', 'Local model name', 'For example qwen3:8b.'),

  num('pipeline.rounds', 'projects', 'Reviews before a PR comes to you', 'A PR with problems is fixed and reviewed again this many times at most.', 3, 1, 6),
  bool('cleanup.auto', 'projects', 'Clean up after runs', 'A run\'s worktree goes to the Trash once its pull request is in and nothing in it is unsaved. Your own finished worktrees wait for one OK on Today.'),
  bool('ci.watch', 'projects', 'Watch CI and deploys after merges', 'A run that fails after a merge comes to Today with the job and step that failed, and a fix is one click. Reading GitHub uses no Actions minutes.'),
  bool('ci.local', 'projects', 'Run CI on this Mac when GitHub gives it no runner', 'Free. It runs the tests and builds of your workflows, never what deploys, publishes or pushes. A pass here settles it, and a pull request is not held for a day.'),
  bool('autoMerge', 'projects', 'Auto-merge', 'The main switch. Off: every PR waits for you. Each project also has its own switch on the Projects page.'),

  pick('display.theme', 'display', 'Theme', '', 'system', ['system', 'light', 'dark']),
  pick('display.density', 'display', 'Density', '', 'comfortable', ['comfortable', 'compact']),
  pick('display.text', 'display', 'Text size', '', 'normal', ['small', 'normal', 'large']),
  bool('display.hideAmounts', 'display', 'Hide amounts of money', 'Blurred until you point at them.', false),
  bool('display.hidePrivate', 'display', 'Blur mail, coach and career text', 'For screen sharing. Point at a line to read it.', false),
];
const BY_KEY = new Map(SCHEMA.map((x) => [x.key, x]));

const M = 'mcp__claude_ai_Copilot_Money__';
const EVERY = [0, 1, 2, 3, 4, 5, 6];

// The specialists. `tools` (read tools on connectors) and `reads` are fixed in code; the rest can be changed.
export const AGENTS = {
  planner: { name: 'Planner', job: 'Lines up project work for the day and asks the few questions only you can answer.', tier: 'fable',
    reads: ['project notes, issues and PRs', 'calendar', 'open items', 'the latest money and career reports', 'your past answers'], instructions: '' },
  mail: { name: 'Mail', job: 'Finds bills, deadlines, appointments and people waiting on you in new mail. Drafts replies; never sends.', tier: 'haiku',
    times: ['07:15', '12:30', '17:30'], days: EVERY, reads: ['new mail'], instructions: '' },
  coach: { name: 'Coach', job: 'Morning orders, lunch check and the evening mirror, from your plan, calendar and log.', tier: 'sonnet',
    times: ['07:00', '11:30', '21:00'], days: EVERY, reads: ['the Coach sheet', 'calendar', 'reminders', 'what waits on you'],
    tools: ['mcp__claude_ai_Google_Sheets__get_values'], instructions: '' },
  money: { name: 'Money', job: 'Weekly check of spending, bills, card credits, fees and how your holdings are spread. Reports facts; never trades or tells you what to buy.',
    tier: 'opus', times: ['07:45'], days: [0], reads: ['Copilot Money', 'finance notes'],
    tools: [...['get-accounts', 'get-transactions-summary', 'search-transactions', 'get-recurrings', 'get-recurring-key-metrics',
      'get-categories-monthly-spent', 'get-monthly-income', 'get-networth-history', 'get-investment-allocation',
      'get-investment-aggregated-holdings'].map((x) => M + x)], instructions: '' },
  balances: { name: 'Balances', job: 'Keeps the Money page current from Copilot Money: balances, spending, bills, credits and the last 10 days of transactions. Numbers only; nothing when Copilot Money is not one of the money sources.',
    tier: 'haiku', times: ['07:30', '17:30'], days: EVERY, reads: ['Copilot Money'], instructions: '' },
  career: { name: 'Career', job: 'The next moves for your jobs and career, checked against your contracts and dates.', tier: 'opus', times: ['07:45'], days: [1],
    reads: ['work and career notes', 'contracts', 'immigration notes when they limit a move'], instructions: '' },
  deadlines: { name: 'Deadlines', job: 'Taxes, renewals, home maintenance and other dated items. Plain code, no model.', tier: 'none', reads: ['your deadlines list'] },
};
const EDITABLE = new Set(['enabled', 'tier', 'times', 'days', 'instructions']);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const at = (o, key) => key.split('.').reduce((x, k) => (x && typeof x === 'object' && Object.hasOwn(x, k) ? x[k] : undefined), o);
export const config = () => readJson(paths().config, {});

export function get(key, cfg = config()) {
  const s = BY_KEY.get(key);
  if (!s) throw new Error(`No such setting: ${key}`);
  const v = at(cfg, key);
  if (v !== undefined) return v;
  return s.derive ? s.derive(cfg) : s.def;
}

function check(s, v) {
  if (s.type === 'bool') {
    if (typeof v !== 'boolean') throw new Error(`${s.label} must be on or off`);
    return v;
  }
  if (s.type === 'number') {
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`${s.label} must be a whole number`);
    if (v < s.min || v > s.max) throw new Error(`${s.label} must be between ${s.min} and ${s.max}`);
    return v;
  }
  if (s.type === 'time') {
    if (!TIME.test(v)) throw new Error(`${s.label} must be a time like 06:30`);
    return v;
  }
  if (s.type === 'select') {
    const choice = s.providers && parseChoice(v);
    if (choice) {
      if (!canDo(choice.provider, s.job || 'quick')) throw new Error(whyNot(choice.provider, s.job || 'quick'));
      return v;
    }
    if (!s.options.some((o) => o.value === v)) throw new Error(`${s.label} must be one of ${s.options.map((o) => o.value).join(', ')}${s.providers ? ', or a provider model like gemini:<model>' : ''}`);
    return v;
  }
  if (s.type === 'list') {
    if (!Array.isArray(v)) throw new Error(`${s.label} must be a list`);
    const xs = [...new Set(v.map((x) => String(x).trim().slice(0, 200)).filter(Boolean))].slice(0, 100);
    const bad = s.options && xs.find((x) => !s.options.some((o) => o.value === x));
    if (bad) throw new Error(`${s.label} can only hold ${s.options.map((o) => o.value).join(', ')}`);
    return xs;
  }
  return String(v ?? '').trim().slice(0, s.max || 200);
}

export function set(key, value) {
  const s = BY_KEY.get(key);
  if (!s) throw new Error(`No such setting: ${key}`);
  const v = check(s, value);
  updateJson(paths().config, {}, (cfg) => {
    const parts = key.split('.');
    const last = parts.pop();
    let o = cfg;
    for (const k of parts) o = o[k] = { ...(o[k] || {}) };
    o[last] = v;
    return cfg;
  });
  return v;
}

export const values = (cfg = config()) => Object.fromEntries(SCHEMA.map((s) => [s.key, get(s.key, cfg)]));

// More read tools for an agent from other connectors, in config.json: "extraTools": { "money": ["mcp__<server>__<tool>"] },
// with "extraReads": { "money": ["<what it reads>"] } for the activity log. Only tools whose name says they read are taken,
// so a typo there never hands an agent a tool that sends, pays or trades.
const READ_TOOL = /^mcp__[\w-]+__(get|list|search|lookup|whats|find|query|read|fetch)[\w-]*$/;
export const extraTools = (id, cfg = config()) => (cfg.extraTools?.[id] || []).filter((t) => typeof t === 'string' && READ_TOOL.test(t));
export const extraReads = (id, cfg = config()) => (cfg.extraReads?.[id] || []).filter((t) => typeof t === 'string').map((t) => t.slice(0, 80));

export function agent(id, cfg = config()) {
  const base = AGENTS[id];
  if (!base) throw new Error(`No such agent: ${id}`);
  const a = { id, enabled: true, ...base, ...(cfg.agents?.[id] || {}) };
  const more = extraTools(id, cfg);
  if (more.length) a.tools = [...new Set([...(a.tools || []), ...more])];
  const reads = extraReads(id, cfg);
  if (reads.length) a.reads = [...new Set([...(a.reads || []), ...reads])];
  return a;
}
export const agents = () => Object.keys(AGENTS).map((id) => ({ ...agent(id), changed: Boolean(config().agents?.[id]), providers: PROVIDER_OK.has(id) }));

// A model for an agent: a Claude tier, or for the agents without tools, a provider model.
function checkTier(id, v) {
  const choice = parseChoice(v);
  if (choice) {
    if (!PROVIDER_OK.has(id)) throw new Error(`${AGENTS[id].name} reads through Claude's connectors, so it needs a Claude model, not ${providerName(choice.provider)}`);
    if (!canDo(choice.provider, id)) throw new Error(whyNot(choice.provider, id));
    return v;
  }
  return check({ type: 'select', label: 'Model', options: TIERS.map((t) => ({ value: t })) }, v);
}

// Change some fields of an agent, or pass null to put it back to how it came.
export function setAgent(id, change) {
  const base = agent(id);
  const next = {};
  for (const [k, v] of Object.entries(change || {})) {
    if (!EDITABLE.has(k) || (AGENTS[id][k] === undefined && k !== 'enabled')) throw new Error(`${k} cannot be changed for ${base.name}`);
    if (k === 'enabled') next.enabled = check({ type: 'bool', label: 'Enabled' }, v);
    else if (k === 'tier') next.tier = checkTier(id, v);
    else if (k === 'instructions') next.instructions = String(v ?? '').slice(0, 6000);
    else if (k === 'times') {
      if (!Array.isArray(v) || !v.length || v.length > 8) throw new Error('Give one to eight times');
      next.times = [...new Set(v.map((t) => check({ type: 'time', label: 'Schedule' }, t)))].sort();
    } else if (k === 'days') {
      if (!Array.isArray(v) || v.some((d) => !EVERY.includes(d))) throw new Error('Days must be 0 (Sunday) to 6');
      next.days = [...new Set(v)].sort();
    }
  }
  updateJson(paths().config, {}, (cfg) => {
    cfg.agents = { ...(cfg.agents || {}) };
    if (change === null) delete cfg.agents[id];
    else cfg.agents[id] = { ...(cfg.agents[id] || {}), ...next };
    return cfg;
  });
  return agent(id);
}

export const owner = () => get('name') || 'the owner';
export const paused = () => get('general.paused') === true;

export function isQuiet(now = new Date()) {
  if (!get('quiet.on')) return false;
  const [a, b, t] = [get('quiet.from'), get('quiet.to'), clock(now)];
  return a <= b ? t >= a && t < b : t >= a || t < b;
}
