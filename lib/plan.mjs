import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths } from './paths.mjs';
import { readJson, writeJson, withLock } from './store.mjs';
import { loadProjects, findProject } from './registry.mjs';
import { zoneDay, isStuck } from './dispatch.mjs';
import { get } from './settings.mjs';
import { clock, tz, zoneLabel } from './when.mjs';
import { decide, who } from './decisions.mjs';
import { fit, link, size } from './short.mjs';

export const PLAN_KINDS = ['build', 'review', 'design', 'plan'];
export const MAX_TASKS = 8;
export const PER_PROJECT = 2;
export const CONSOLE_URL = `http://localhost:${process.env.MARSHAL_PORT || 4100}`;

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ---------- pure decisions ----------

export function normalizePlan(raw, projects, now, model) {
  const perProject = {};
  const tasks = [];
  for (const x of Array.isArray(raw?.tasks) ? raw.tasks : []) {
    const project = projects.find((p) => p.id === x?.project);
    const title = str(x?.title, 120);
    const instruction = str(x?.instruction, 1500);
    if (!project || !project.active || !PLAN_KINDS.includes(x.kind) || !title || !instruction) continue;
    if ((perProject[project.id] = (perProject[project.id] || 0) + 1) > PER_PROJECT) continue;
    if (tasks.length >= MAX_TASKS) break;
    tasks.push({ n: tasks.length + 1, project: project.id, name: project.name, kind: x.kind, title, instruction,
      why: str(x.why, 300), status: 'proposed' });
  }
  return { day: zoneDay(now), createdAt: now.toISOString(), model, summary: str(raw?.summary, 600),
    weekReview: str(raw?.weekReview, 1500) || null, tasks };
}

// Plan again: tasks the owner already acted on stay as they are; new proposals are numbered after them.
export function replan(prev, next) {
  if (!prev) return next;
  const kept = prev.tasks.filter((x) => x.status !== 'proposed');
  const used = kept.filter((x) => x.status !== 'skipped').length;
  let n = Math.max(0, ...prev.tasks.map((x) => x.n));
  const fresh = next.tasks.slice(0, Math.max(0, MAX_TASKS - used)).map((x) => ({ ...x, n: ++n }));
  return { ...next, tasks: [...kept, ...fresh] };
}

export const ceoDue = (now, plan, tries = 0) => !plan && (tries || 0) < 3 && clock(now) >= get('plan.time');

const wanted = (nums) => (x) => nums === 'all' || nums.includes(x.n);

export const selectProposed = (plan, nums) => plan.tasks.filter((x) => x.status === 'proposed' && wanted(nums)(x));

// A task in the decisions note: its title, the project's name and the issue it opened.
const keepTask = (x, choice, by, projects) => decide({ what: x.title, choice, by, area: 'work', project: findProject(projects, x.project)?.name || x.project, url: x.issueUrl });

export function skipTasks(plan, nums, { by = who(), projects = loadProjects() } = {}) {
  const hit = selectProposed(plan, nums);
  for (const x of hit) {
    Object.assign(x, { status: 'skipped', error: undefined });
    keepTask(x, 'skipped', by, projects);
  }
  return hit.map((x) => x.n);
}

export function editTask(plan, n, { title, instruction, kind } = {}) {
  const x = plan.tasks.find((y) => y.n === n);
  if (!x || x.status !== 'proposed' || (kind !== undefined && !PLAN_KINDS.includes(kind))) return false;
  if (title !== undefined && str(title, 120)) x.title = str(title, 120);
  if (instruction !== undefined && str(instruction, 1500)) x.instruction = str(instruction, 1500);
  if (kind !== undefined) x.kind = kind;
  return true;
}

// Queued tasks start while there is room: under `max` Marshal runs going, and none in the task's project.
export function pickToStart(plan, runs, max, now, ok = () => true) {
  const going = runs.filter((r) => r.status === 'running' && !isStuck(r, now));
  const busy = new Set(going.map((r) => r.project));
  let slots = max - going.length;
  const picks = [];
  for (const x of plan.tasks) {
    if (slots <= 0) break;
    if (x.status !== 'queued' || busy.has(x.project) || !ok(x)) continue;
    picks.push(x);
    busy.add(x.project);
    slots -= 1;
  }
  return picks;
}

export function planWaiting(plan) {
  const n = plan ? plan.tasks.filter((x) => x.status === 'proposed').length : 0;
  return n ? { key: `plan:${plan.day}`, text: `Today's plan: ${n} task${n === 1 ? '' : 's'} to approve`, url: CONSOLE_URL }
    : null;
}

// One line a task. `alone` are the tasks Marshal started by itself.
export function planMessage(plan, url = CONSOLE_URL, alone = []) {
  const open = plan.tasks.filter((x) => x.status === 'proposed');
  const going = plan.tasks.filter((x) => alone.includes(x.n));
  const row = (x) => `${x.n}. ${x.name}: ${link(fit(x.title, size(70)), null)}`;
  return [
    ...(going.length ? [`Started today: ${going.length} task${going.length === 1 ? '' : 's'}`, ...going.map(row)] : []),
    ...(open.length ? [`Today's plan: ${open.length} task${open.length === 1 ? '' : 's'} to approve`, ...open.map(row), 'Say "go", or "skip 2".'] : []),
    ...(!going.length && !open.length ? ["Today's plan: nothing new."] : []),
  ].join('\n');
}

export const taskInstruction = (x) => (x.issueUrl ? `Do ${x.issueUrl}: ${x.instruction}` : x.instruction);

// ---------- files ----------

const planFile = (day) => join(paths().plans, `${day}.json`);
export const loadPlan = (day) => readJson(planFile(day), null);

// One lock shared by the console, the CLI and the check, so a task is claimed and started once. It is held across gh and
// claude calls, so it goes stale only after 20 minutes.
const withPlan = (fn) => withLock(paths().planLock, fn, { busy: 'the plan is busy; try again' });

export function updatePlan(day, fn) {
  return withPlan(() => {
    const plan = loadPlan(day);
    if (!plan) return null;
    try {
      return fn(plan);
    } finally {
      writeJson(planFile(day), plan);
    }
  });
}

// A new plan from the CEO joins the plan on disk as it is now, so approvals made meanwhile are kept.
export const mergePlan = (next) => withPlan(() => {
  const merged = replan(loadPlan(next.day), next);
  writeJson(planFile(next.day), merged);
  return merged;
});

export function createIssue(repo, title, body) {
  const r = spawnSync('gh', ['issue', 'create', '-R', repo, '--title', title, '--body', body],
    { encoding: 'utf8', timeout: 60_000 });
  const url = /https:\/\/github\.com\/\S+\/issues\/\d+/.exec(r.stdout || '')?.[0];
  if (!url) throw new Error((r.stderr || r.error?.message || 'gh issue create failed').trim().slice(0, 200));
  return url;
}

const zoneClock = (d) => new Intl.DateTimeFormat('en-US', { timeZone: tz(), hour: 'numeric',
  minute: '2-digit' }).format(d);

// Approving a code task opens its GitHub issue first, so the issue list stays the one task list.
export function approveTasks(day, nums, { createIssue: create = createIssue, projects = loadProjects(),
  now = new Date(), by = who() } = {}) {
  const approved = [];
  const failed = [];
  updatePlan(day, (plan) => {
    for (const x of selectProposed(plan, nums)) {
      const project = findProject(projects, x.project);
      try {
        if (!project?.active) throw new Error(`${project?.name || x.project} is parked`);
        if (project.kind === 'code' && project.repo) {
          x.issueUrl = create(project.repo, x.title,
            `${x.instruction}\n\nWhy: ${x.why || 'part of the day\'s plan'}\n\nLined up by Marshal's morning plan; ` +
            `approved ${zoneClock(now)} ${zoneLabel(now)}.`);
        }
        Object.assign(x, { status: 'queued', error: undefined });
        approved.push(x.n);
        keepTask(x, 'approved', by, projects);
      } catch (e) {
        x.error = String(e.message || e).slice(0, 200);
        failed.push({ n: x.n, error: x.error });
      }
    }
  });
  return { approved, failed };
}

// With "start the plan alone" on, building and planning tasks need no click. No issue is opened for them: nobody has read
// the text yet, and a repo can be public.
export function autoApprove(day, { projects = loadProjects() } = {}) {
  if (!get('plan.auto')) return [];
  return updatePlan(day, (plan) => plan.tasks.filter((x) => x.status === 'proposed' && ['build', 'plan'].includes(x.kind)
    && findProject(projects, x.project)?.active).map((x) => {
    Object.assign(x, { status: 'queued', alone: true, error: undefined });
    keepTask(x, 'started on its own', 'Marshal', projects);
    return x.n;
  })) || [];
}

// A started task takes over how its run ended.
export function settlePlan(day, runs) {
  const plan = loadPlan(day);
  const ended = new Map(runs.filter((r) => r.endedAt && r.status !== 'running').map((r) => [r.id, r]));
  if (!plan?.tasks.some((x) => x.status === 'started' && ended.has(x.runId))) return;
  updatePlan(day, (p) => {
    for (const x of p.tasks) {
      const r = x.status === 'started' && ended.get(x.runId);
      if (r) Object.assign(x, { status: ['done', 'blocked'].includes(r.status) ? r.status : 'failed', ...(r.prUrl ? { prUrl: r.prUrl } : {}) });
    }
  });
}

export function startQueued(day, { dispatch, readRuns = () => readJson(paths().runs, []), now = new Date(),
  max = 4, projects = loadProjects(), weekRuns } = {}) {
  const started = [];
  updatePlan(day, (plan) => {
    const active = (x) => Boolean(findProject(projects, x.project)?.active);
    for (const x of pickToStart(plan, readRuns(), max, now, active)) {
      try {
        const run = dispatch(findProject(projects, x.project), x.kind, taskInstruction(x), { now, weekRuns });
        Object.assign(x, { status: 'started', runId: run.id, error: undefined });
        started.push({ n: x.n, run });
      } catch (e) {
        x.error = String(e.message || e).slice(0, 200);
      }
    }
  });
  return started;
}

export const readBrief = () => {
  try {
    return readFileSync(paths().brief, 'utf8');
  } catch {
    return '';
  }
};
