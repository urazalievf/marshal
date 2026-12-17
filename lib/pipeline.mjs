import { pickModel } from './router.mjs';
import { isStuck } from './dispatch.mjs';
import { findProject, autoMergeLocked } from './registry.mjs';
import { get } from './settings.mjs';
import { fit, oneLine, size } from './short.mjs';

// Every PR an Marshal build opens gets a second check before it reaches the owner: build → check → (fix → check) →
// ready → merged by Marshal (auto-merge projects) or waiting for him. Plain code; models run only in the runs.

const START_KINDS = new Set(['build', 'design', 'review']);
export const CONFLICT = 'It has merge conflicts with the base branch: merge the base branch into it and resolve them, keeping what both sides meant.';
const TERMINAL = new Set(['merged', 'dropped']);
const maxRounds = () => get('pipeline.rounds');
const KEEP_MS = 14 * 86_400_000;
const HUNG_MS = 6 * 3_600_000;
const CI_WAIT_MS = 24 * 3_600_000;
const FRESH_MS = 3 * 24 * 3_600_000;
const PR_RE = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/;

export function checkInstruction(e) {
  const again = e.round > 1
    ? ` It was reviewed before and changed since, for: ${(e.fixFindings || e.findings || []).join('; ') || 'a change to the PR'}. Check only that this is right now and that the change broke nothing; raise something new only if it would do harm.`
    : '';
  return [
    `Review pull request ${e.pr} (${e.repo}#${e.number}) before it merges. It was opened for this task: ${e.task}.${again}`,
    `Read the issue it links and the whole diff (gh pr view ${e.number} -R ${e.repo} --comments, gh pr diff ${e.number} -R ${e.repo}).`,
    `In this worktree check out its head without a branch (git fetch origin pull/${e.number}/head && git switch --detach FETCH_HEAD)`,
    "and run the repo's full local check.",
    'Pass it only if it does what the task asked, is correct, has tests where the repo expects them, follows the',
    "repo's CLAUDE.md, and is safe to merge (no secrets, no deploys, nothing destructive). Otherwise answer fix, with",
    'each finding as file:line and what to change. Minor points (style, wording, a nicer way to do it) never hold it up: pass it',
    'and put them in safe.',
  ].join(' ');
}

export function fixInstruction(e, findings) {
  return [
    `Fix pull request ${e.pr} (${e.repo}#${e.number}, branch ${e.branch}). What needs fixing:`,
    ...findings.map((f) => `- ${f}`),
    `Work on that PR's own branch: git fetch origin ${e.branch} && git switch --detach FETCH_HEAD. Fix each point,`,
    `run the full local check, then push once with git push origin HEAD:${e.branch}.`,
    `Do not open a new pull request; report ${e.pr} as pr_url.`,
  ].join('\n');
}

// Looking at the fixes again is smaller work than the first review, so it goes to the model that does fixes.
const modelKind = (kind, e) => (kind === 'check' && e.round > 1 ? 'fix' : kind);

function heldFor(kind, c, e) {
  const project = findProject(c.projects, e.project);
  if (!project?.active) return `${project?.name || e.project} is parked, so Marshal will not ${kind === 'check' ? 'review' : 'fix'} it until you activate it`;
  if (kind === 'fix' && c.ci?.over75) return 'CI minutes are past 75% of the budget';
  const max = c.models.maxParallelRuns || 4;
  const busy = c.runs.filter((r) => r.status === 'running' && !isStuck(r, c.now)).length + c.started.filter((r) => r.status === 'running').length;
  if (busy >= max) return `${busy} agents are already running (the limit is ${max})`;
  const { tier } = pickModel(modelKind(kind, e), { weekRuns: c.weekRuns, config: c.models, localUp: false });
  const cap = c.models.weeklyRunCaps?.[tier];
  if (cap !== undefined && (c.weekRuns?.[tier] || 0) >= cap) return `${tier === 'opus' ? 'Opus' : tier} is at its weekly cap of ${cap} runs`;
  return null;
}

function startRun(e, c, set, kind, instruction) {
  const project = findProject(c.projects, e.project);
  const run = c.deps.dispatch(project, kind, instruction, { weekRuns: c.weekRuns, now: c.now, modelKind: modelKind(kind, e) });
  c.started.push(run);
  if (run.status !== 'running') {
    set({ stage: 'needs', reason: `Could not start the ${kind === 'check' ? 'review' : 'fix'}: ${run.error || run.status}` });
    return null;
  }
  return run;
}

function knowOwner(e, v) {
  if (e.ownKnown || !v.createdAt) return;
  e.ownPr = Boolean(e.runStartedAt && new Date(v.createdAt) >= new Date(e.runStartedAt));
  e.ownKnown = true;
}

function startReview(e, c, set) {
  const held = heldFor('check', c, e);
  if (held) return set({ stage: 'review-due', note: held });
  const v = c.deps.prView(e.pr);
  if (!e.branch) e.branch = v.headRefName;
  if (!e.title) e.title = v.title;
  // Only a PR the run itself opened can be merged by Marshal; one that existed before the run waits for the owner.
  knowOwner(e, v);
  const run = startRun(e, c, set, 'check', checkInstruction(e));
  if (run) set({ stage: 'reviewing', reviewRun: run.id, reviewedSha: v.headRefOid, verdict: null, note: null });
}

function startFix(e, c, set) {
  const held = heldFor('fix', c, e);
  if (held) return set({ stage: 'fix-due', note: held });
  const run = startRun(e, c, set, 'fix', fixInstruction(e, e.fixFindings || e.findings || []));
  if (run) set({ stage: 'fixing', fixRun: run.id, note: null });
}

// The PR's head is no longer the one reviewed: review again, once.
function moved(e, c, set) {
  if (e.round >= maxRounds()) return set({ stage: 'needs', reason: 'It changed after the last review' });
  set({ round: e.round + 1, stage: 'review-due', fixFindings: ['changes pushed after the review'] });
  return startReview(e, c, set);
}

function readyStep(e, c, set, pr) {
  if (pr.head && e.reviewedSha && pr.head !== e.reviewedSha) return moved(e, c, set);
  set({ checks: pr.checks, draft: Boolean(pr.draft) });
  if (pr.checks === 'pending' || pr.checks === 'unknown') {
    const since = e.readySince || c.now.toISOString();
    if (c.now - new Date(since) > CI_WAIT_MS) return set({ stage: 'needs', reason: 'CI has not finished in 24 hours' });
    return set({ stage: 'ready', readySince: since });
  }
  set({ readySince: null });
  if (pr.checks === 'fail') {
    if (e.round >= maxRounds()) return set({ stage: 'needs', reason: 'CI fails after the review' });
    set({ stage: 'fix-due', fixFindings: [`CI fails on this PR. Run gh pr checks ${e.number} -R ${e.repo} to see which checks, and fix them.`] });
    return startFix(e, c, set);
  }
  const project = findProject(c.projects, e.project);
  const auto = project?.autoMerge === true && project.active && !autoMergeLocked(project.id) && c.cfg.autoMerge !== false;
  if (!auto) return set({ stage: 'waiting', note: null });
  if (e.ownPr !== true && e.ownKnown) return set({ stage: 'waiting', note: 'Marshal did not open this PR, so it waits for you' });
  // Up to 0.4.0 Marshal never asked GitHub when a PR was opened, so every one was marked as not its own. Those are looked at
  // again, but only a recent review merges by itself.
  const reviewedAt = c.runById.get(e.reviewRun)?.endedAt;
  if (e.ownPr !== true && !(reviewedAt && c.now - new Date(reviewedAt) < FRESH_MS)) return set({ stage: 'waiting', note: 'It was reviewed a while ago, so it waits for you' });
  const v = c.deps.prView(e.pr);
  if (e.ownPr !== true) knowOwner(e, v);
  if (e.ownPr !== true) return set({ stage: 'waiting', note: 'Marshal did not open this PR, so it waits for you' });
  if (v.state === 'MERGED') return set({ stage: 'merged', mergedBy: 'you', mergedAt: c.now.toISOString() });
  if (v.state === 'CLOSED') return set({ stage: 'dropped' });
  if (v.headRefOid !== e.reviewedSha) return moved(e, c, set);
  if (v.isDraft) return set({ stage: 'waiting', note: 'It is a draft', draft: true });
  if (v.mergeable === 'CONFLICTING') {
    if (e.round >= maxRounds()) return set({ stage: 'needs', reason: 'It has merge conflicts with the base branch' });
    set({ stage: 'fix-due', fixFindings: [CONFLICT] });
    return startFix(e, c, set);
  }
  if (v.mergeable !== 'MERGEABLE') return set({ stage: 'ready', note: 'GitHub is still working out whether it can merge' });
  const m = c.deps.mergePr(e.pr, e.repo, e.reviewedSha);
  if (!m.ok) return set({ stage: 'needs', reason: `Marshal could not merge it: ${String(m.error || 'unknown error').slice(0, 200)}` });
  set({ stage: 'merged', mergedBy: 'marshal', mergedAt: c.now.toISOString(), method: m.method, note: null });
  c.merged.push(e);
}

function advance(e, c) {
  const set = (o) => Object.assign(e, o, { updatedAt: c.now.toISOString() });
  let pr = c.openPrs.find((p) => p.url === e.pr) || null;
  if (!pr) {
    const v = c.deps.prView(e.pr);
    if (v.state === 'MERGED') return set({ stage: 'merged', mergedBy: 'you', mergedAt: c.now.toISOString() });
    if (v.state === 'CLOSED') return set({ stage: 'dropped' });
    if (e.acked) return;
    pr = { url: e.pr, title: v.title, branch: v.headRefName, head: v.headRefOid, draft: v.isDraft, checks: 'unknown' };
  }
  // He dropped it: Marshal leaves it alone.
  if (e.acked) return;
  if (!e.title) e.title = pr.title;
  if (!e.branch) e.branch = pr.branch;

  const hung = (r, what) => r?.status === 'running' && c.now - new Date(r.startedAt) > HUNG_MS
    && set({ stage: 'needs', reason: `The ${what} run has been going for over 6 hours` });
  if (e.stage === 'fixing') {
    const r = c.runById.get(e.fixRun);
    if (hung(r, 'fix')) return;
    if (!r || r.status === 'running') return;
    if (r.status !== 'done') {
      return set({ stage: 'needs', reason: `The fix run did not finish (${r.status})${r.summary ? `: ${r.summary}` : ''}` });
    }
    set({ stage: 'review-due', round: e.round + 1 });
  }
  if (e.stage === 'reviewing') {
    const r = c.runById.get(e.reviewRun);
    if (hung(r, 'review')) return;
    if (!r || r.status === 'running') return;
    if (r.status !== 'done' || !['pass', 'fix'].includes(r.verdict)) {
      return set({ stage: 'needs', reason: `The review gave no verdict (${r.status})` });
    }
    set({ verdict: r.verdict, findings: r.findings || [], safe: r.safe || '', fixFindings: null });
    if (r.verdict === 'fix') {
      if (e.round >= maxRounds()) return set({ stage: 'needs', reason: `Review still finds problems after ${maxRounds()} rounds` });
      set({ stage: 'fix-due' });
    } else set({ stage: 'ready' });
  }
  // Stopped in the last days at a lower limit than the one in Settings now: it goes on. An older one waits for his word.
  if (e.stage === 'needs' && e.findings?.length && /^Review still finds problems/.test(e.reason || '') && e.round < maxRounds()
    && c.now - new Date(e.updatedAt || e.createdAt) < FRESH_MS) set({ stage: 'fix-due', reason: null });
  if (e.stage === 'review-due') return startReview(e, c, set);
  if (e.stage === 'fix-due') return startFix(e, c, set);
  if (e.stage === 'ready' || e.stage === 'waiting') return readyStep(e, c, set, pr);
}

export function pipelineStep({ entries, runs, openPrs, projects, cfg = {}, models, ci, weekRuns = {}, now, since, deps }) {
  const c = { runs, openPrs, projects, cfg, models, ci, weekRuns, now, deps, started: [], merged: [],
    runById: new Map(runs.map((r) => [r.id, r])) };
  const out = entries
    .filter((e) => !(TERMINAL.has(e.stage) && now - new Date(e.updatedAt || e.createdAt) > KEEP_MS))
    .map((e) => ({ ...e }));
  const known = new Set(out.map((e) => e.pr));
  for (const r of runs) {
    if (r.status !== 'done' || !r.prUrl || !START_KINDS.has(r.kind) || known.has(r.prUrl)) continue;
    if (!since || new Date(r.startedAt) < new Date(since)) continue;
    const project = findProject(projects, r.project);
    const m = PR_RE.exec(r.prUrl);
    if (!project || project.kind !== 'code' || !project.active || !m) continue;
    // A run can only start a pipeline for a PR in its own project's repo.
    if (m[1].toLowerCase() !== String(project.repo || '').toLowerCase()) continue;
    known.add(r.prUrl);
    out.push({ pr: r.prUrl, repo: m[1], number: Number(m[2]), project: project.id, title: '', branch: null,
      task: r.instruction, buildRun: r.id, runStartedAt: r.startedAt, round: 1, stage: 'review-due', createdAt: now.toISOString(),
      updatedAt: now.toISOString() });
  }
  for (const e of out) {
    if (TERMINAL.has(e.stage)) continue;
    try {
      advance(e, c);
    } catch (err) {
      deps.log?.(`pipeline ${e.pr}: ${String(err.message || err).slice(0, 200)}`);
    }
  }
  return { entries: out, started: c.started, merged: c.merged };
}

// He sends a stopped PR round once more: a fix and a review, or only a review if there is nothing to fix.
export function oneMoreRound(e, now = new Date()) {
  const fix = e.fixFindings || (e.findings?.length ? e.findings : /conflict/.test(e.reason || '') ? [CONFLICT] : null);
  return { ...e, stage: fix ? 'fix-due' : 'review-due', ...(fix ? { fixFindings: fix } : {}), round: Math.max(1, Math.min(e.round, maxRounds()) - 1), reason: null, acked: false, updatedAt: now.toISOString() };
}

export function pipelineWaiting(entries, projects) {
  const name = (id) => findProject(projects, id)?.name || id;
  const w = [];
  for (const e of entries) {
    if (e.acked) continue;
    const label = `${name(e.project)} #${e.number}`;
    const title = e.title ? `: ${oneLine(e.title, size(70))}` : '';
    const more = (...parts) => parts.flat().filter(Boolean).join('\n');
    const base = { project: e.project, url: e.pr };
    // A draft cannot be merged: it waits apart until someone marks it ready for review on GitHub.
    if (e.stage === 'waiting' && e.draft) {
      w.push({ ...base, key: `draft:${e.pr}`, kind: 'pr', batch: true, text: `${label} is a draft${title}`,
        more: more('Review passed. Mark it ready for review on GitHub, then it can be merged.', e.safe) });
    } else if (e.stage === 'waiting') {
      w.push({ ...base, key: `merge:${e.pr}`, kind: 'merge', batch: true, text: `${label}${title}`,
        more: more(`Review passed, ${e.checks === 'none' ? 'no CI' : 'CI passed'}.`, e.safe, e.note) });
    } else if (e.stage === 'needs') {
      w.push({ ...base, key: `pipe:${e.pr}:${e.round}`, kind: 'pr', text: fit(`${label}: ${oneLine(e.reason || 'needs you', 80)}`, size(110)),
        more: more(e.title, e.reason, (e.findings || []).map((f) => `- ${f}`)) });
    } else if ((e.stage === 'fix-due' || e.stage === 'review-due') && e.note) {
      w.push({ ...base, key: `hold:${e.pr}`, kind: 'hold', batch: true, text: fit(`${label} waits: ${e.note}`, size(110)) });
    }
  }
  return w;
}
