import { paths } from './paths.mjs';
import { ours } from './legacy.mjs';
import { readJson, updateJson } from './store.mjs';
import { prView, mergePr } from './github.mjs';
import { CONFLICT } from './pipeline.mjs';
import { decideOnce, who } from './decisions.mjs';
import { loadProjects } from './registry.mjs';

// His merges, one or all, from the console or `marshal merge`.

// GitHub shows a PR red when its checks failed or were stopped, or when they passed only on this Mac. Such a PR merges
// only on its own, when he says anyway, never in merge all.
const isRed = (pr, entry) => entry?.checks === 'local' || ['fail', 'stopped'].includes(pr.checks);

export function mergeOne(url, { view = prView, merge = mergePr, by = who(), anyway = false } = {}) {
  const p = paths();
  const pr = (readJson(p.state, {}).openPrs || []).find((x) => x.url === url);
  if (!pr) throw new Error('That is not an open pull request of yours that Marshal knows about');
  const v = view(url);
  if (v.state !== 'OPEN') throw new Error(`It is ${String(v.state).toLowerCase()} already`);
  // A PR Marshal reviewed merges only at the commit that was reviewed; anything pushed since needs a new review.
  // While a review or a fix is going, reviewedSha is the commit being looked at, not one that passed.
  const entry = readJson(p.pipelines, []).find((e) => e.pr === url);
  if (entry && entry.stage !== 'waiting') throw new Error('An agent is working on it again. It comes back once it is reviewed');
  if (isRed(pr, entry) && !anyway) {
    throw new Error(`Its CI is red on GitHub, so it merges only on its own: Merge anyway on Today, or marshal merge ${pr.number} --anyway`);
  }
  const reviewed = entry?.reviewedSha;
  const r = merge(url, pr.repo, reviewed || v.headRefOid);
  if (!r.ok) {
    if (reviewed && v.headRefOid !== reviewed) throw new Error('It changed after Marshal reviewed it, so Marshal will review it again first');
    if (reviewed && /not mergeable|conflict|cleanly/i.test(r.error || '')) {
      const at = new Date().toISOString();
      updateJson(p.pipelines, [], (list) => list.map((e) => (e.pr === url ? { ...e, stage: 'fix-due', fixFindings: [CONFLICT], round: 1, updatedAt: at } : e)));
      updateJson(p.state, {}, (st) => ({ ...st, waiting: (st.waiting || []).filter((w) => w.url !== url) }));
      throw new Error('It has conflicts. An agent resolves them and it comes back reviewed');
    }
    throw new Error(r.error || 'GitHub refused the merge');
  }
  const at = new Date().toISOString();
  updateJson(p.pipelines, [], (list) => list.map((e) => (e.pr === url ? { ...e, stage: 'merged', mergedBy: 'you', mergedAt: at, updatedAt: at } : e)));
  updateJson(p.state, {}, (st) => ({ ...st, openPrs: (st.openPrs || []).filter((x) => x.url !== url), waiting: (st.waiting || []).filter((w) => w.url !== url) }));
  keepMerge({ url, repo: pr.repo, number: pr.number, title: pr.title || v.title }, by);
  return { ok: true, method: r.method };
}

// A merge in the decisions note, once, whether he merged it here, Marshal merged it, or it was merged on GitHub.
export function keepMerge({ url, repo, number, title }, by, choice = 'merged') {
  const project = loadProjects().find((x) => String(x.repo || '').toLowerCase() === String(repo || '').toLowerCase());
  return decideOnce({ key: `merge:${url}`, what: `Merge #${number ?? url.split('/').pop()}: ${title || 'pull request'}`, choice, by, area: 'work', project: project?.name, url });
}

// PRs the check saw merged since last time: Marshal's own merges after a review, and merges on GitHub.
export function keepMerged(merged, seen = [], pipelines = []) {
  for (const m of merged.filter((x) => !seen.includes(x.url))) {
    const marshal = ours(pipelines.find((e) => e.pr === m.url)?.mergedBy);
    keepMerge(m, marshal ? 'Marshal (auto-merge)' : 'GitHub', marshal ? 'merged' : 'merged on GitHub');
  }
}

export const readyToMerge = () => (readJson(paths().state, {}).waiting || []).filter((w) => w.key?.startsWith('merge:'));

// `which`: 'all', or the PR numbers or URLs. Only PRs that passed Marshal's review and CI; deps.anyway merges a named one
// that is red on GitHub.
export function mergeReviewed(which, deps = {}) {
  const ready = readyToMerge();
  const named = (x) => {
    const hits = ready.filter((w) => w.url === x || w.url.endsWith(`/pull/${x}`));
    if (hits.length > 1) throw new Error(`#${x} is in more than one project: give its full URL`);
    return hits;
  };
  const picked = which === 'all' ? ready : [...new Set(which.flatMap(named))];
  // Merge all leaves out a PR that is red on GitHub: he merges that one on its own.
  const left = which === 'all' ? picked.filter((w) => w.redCi) : [];
  const list = picked.filter((w) => !left.includes(w));
  if (!list.length && !left.length) throw new Error('There is no reviewed pull request like that to merge');
  const out = { merged: [], failed: [], left: left.map((w) => ({ url: w.url, text: w.text })) };
  for (const w of list) {
    try {
      mergeOne(w.url, deps);
      out.merged.push({ url: w.url, text: w.text });
    } catch (e) {
      out.failed.push({ url: w.url, text: w.text, error: String(e.message || e).slice(0, 200) });
    }
  }
  return out;
}
