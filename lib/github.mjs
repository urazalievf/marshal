import { spawnSync } from 'node:child_process';

// CANCELLED is not here: a run that was superseded or stopped failed nothing. One that also ran to the end under the same
// name was superseded and counts for what that run found; one that never finished is "stopped", and the pipeline asks
// GitHub why (a job GitHub never gave a runner runs on this Mac instead, see cicd.mjs).
const FAIL = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);

export function checkState(rollup = []) {
  if (!rollup.length) return 'none';
  let pending = false;
  const done = new Set(rollup.filter((c) => (c.conclusion || c.state) && !['CANCELLED', 'PENDING', 'EXPECTED'].includes(c.conclusion || c.state)).map((c) => c.name));
  let stopped = false;
  for (const c of rollup) {
    const verdict = c.conclusion || c.state || '';
    if (FAIL.has(verdict)) return 'fail';
    if ((c.status && c.status !== 'COMPLETED') || ['PENDING', 'EXPECTED'].includes(verdict)) pending = true;
    else if (verdict === 'CANCELLED' && !done.has(c.name)) stopped = true;
  }
  return pending ? 'pending' : stopped ? 'stopped' : 'pass';
}

export const mapPr = (repo, raw) => ({
  repo,
  number: raw.number,
  title: raw.title,
  url: raw.url,
  draft: Boolean(raw.isDraft),
  branch: raw.headRefName,
  checks: checkState(raw.statusCheckRollup || []),
  head: raw.headRefOid || null,
  mergedAt: raw.mergedAt || null,
  sha: raw.mergeCommit?.oid || null,
  createdAt: raw.createdAt || null,
});

function gh(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${(r.stderr || r.error || '').toString().trim()}`);
  return JSON.parse(r.stdout || '[]');
}

export const PR_LIST_FIELDS = 'number,title,url,isDraft,headRefName,headRefOid,statusCheckRollup,createdAt';
// createdAt tells Marshal whether one of its runs opened the PR; without it no PR ever counts as its own.
export const PR_VIEW_FIELDS = 'number,title,state,isDraft,mergeable,headRefOid,headRefName,createdAt';

export const openPRs = (repo) =>
  gh(['pr', 'list', '-R', repo, '--state', 'open', '--author', '@me', '-L', '30', '--json', PR_LIST_FIELDS]).map((p) => mapPr(repo, p));

export const mergedSince = (repo, iso) =>
  gh(['pr', 'list', '-R', repo, '--state', 'merged', '-L', '20', '--search', `merged:>=${iso.slice(0, 19)}Z`,
    '--json', 'number,title,url,headRefName,mergedAt,mergeCommit'])
    .map((p) => mapPr(repo, p))
    .filter((p) => p.mergedAt >= iso);

export const prView = (url) =>
  gh(['pr', 'view', url, '--json', PR_VIEW_FIELDS]);

// The newest pull request made from a branch, open, merged or closed; null when there is none.
export const prForBranch = (repo, branch) =>
  gh(['pr', 'list', '-R', repo, '--head', branch, '--state', 'all', '-L', '5', '--json', 'number,state,url,headRefOid'])[0] || null;

// The open issues he wrote himself, each with the last time he opened, reopened, edited, renamed, labeled or commented on
// it. One GraphQL call; null when GitHub does not answer.
const ISSUES_QUERY = `query($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number createdAt author { login } lastEditedAt editor { login }
        comments(last: 20) { nodes { createdAt lastEditedAt author { login } editor { login } } }
        timelineItems(last: 20, itemTypes: [REOPENED_EVENT, RENAMED_TITLE_EVENT, LABELED_EVENT, UNLABELED_EVENT]) {
          nodes {
            ... on ReopenedEvent { createdAt actor { login } }
            ... on RenamedTitleEvent { createdAt actor { login } }
            ... on LabeledEvent { createdAt actor { login } }
            ... on UnlabeledEvent { createdAt actor { login } }
          }
        }
      }
    }
  }
}`;

export function issueTouches(raw) {
  const me = raw?.data?.viewer?.login;
  const nodes = raw?.data?.repository?.issues?.nodes;
  if (!me || !Array.isArray(nodes)) return null;
  const his = (who) => who?.login === me;
  const latest = (times) => times.filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) || null;
  return nodes.filter((i) => his(i?.author)).map((i) => ({
    number: i.number,
    touchedAt: latest([i.createdAt, his(i.editor) && i.lastEditedAt,
      ...(i.comments?.nodes || []).flatMap((c) => [his(c?.author) && c.createdAt, his(c?.editor) && c.lastEditedAt]),
      ...(i.timelineItems?.nodes || []).map((e) => his(e?.actor) && e.createdAt)]),
  }));
}

export function openIssues(repo) {
  const [owner, name] = String(repo).split('/');
  try {
    return issueTouches(gh(['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `query=${ISSUES_QUERY}`]));
  } catch {
    return null;
  }
}

// The repo's own merge method, merge commit first. --match-head-commit makes GitHub refuse the merge if the
// head moved since the review.
export function mergeMethod(settings) {
  if (settings.mergeCommitAllowed) return 'merge';
  if (settings.squashMergeAllowed) return 'squash';
  if (settings.rebaseMergeAllowed) return 'rebase';
  return null;
}

export function mergePr(url, repo, sha) {
  try {
    const method = mergeMethod(gh(['repo', 'view', repo, '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed']));
    if (!method) return { ok: false, error: 'the repo allows no merge method' };
    const r = spawnSync('gh', ['pr', 'merge', url, `--${method}`, '--match-head-commit', sha], { encoding: 'utf8', timeout: 120_000 });
    if (r.status !== 0) return { ok: false, error: (r.stderr || r.stdout || String(r.error || '')).trim().slice(0, 300) };
    return { ok: true, method };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 300) };
  }
}
