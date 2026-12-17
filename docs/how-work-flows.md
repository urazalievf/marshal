# How work flows

Marshal's rule for code: agents open pull requests, a second agent reviews every one, and only you (or a project you
marked for it) merges. This page follows a task from the morning plan to a merge, and what happens after.

## Who does what

```mermaid
flowchart TD
  you([You]) -->|approve plans, answer, merge| chief[Chief]
  chief -->|marshal send| run[Agent run in a project]
  plan[Morning planner] -->|tasks you approve| run
  run -->|one pull request| check[Review agent]
  check -->|findings| fix[Fix agent]
  fix --> check
  check -->|passed| ci{CI}
  ci -->|green, auto-merge on| merged[Merged by Marshal]
  ci -->|green, otherwise| list[Your merge list on Today]
  list -->|Merge| merged
  merged --> watch[CI watch after the merge]
  watch -->|failed| today[Today: Fix it, Run it here, Run again on GitHub]
```

## The morning plan

At 6:30 AM (Settings > General > Morning plan) one planner call reads your brief, every active project's hub note,
your open issues, open pull requests and recent runs. It lines up at most 8 tasks, at most 2 per project, and asks at
most 3 questions only you can answer. On Sundays it adds a review of the week.

Nothing starts until you approve. "go" to the chief, or Approve all on the Plan and PRs page, approves everything;
"approve 1 3" approves two. An approved task in a code project becomes a GitHub issue first, then an agent starts on
it when there is room: at most 4 agents at once, and one planned task per project at a time. If you want small tasks to start without
asking, turn on Settings > General > Start the plan's small tasks without asking. Design work and big reviews still
ask.

## A run

Each task, and each message you send the chief for a project, becomes a run: a background Claude Code session in a
worktree of its own (`.claude/worktrees/marshal-<run>` inside the project), on the model its kind calls for (see
[Models and costs](models-and-costs.md)). A run:

- opens at most one pull request and reports back with a short summary;
- never merges, deploys, releases or publishes;
- follows the project's `rules` from your project list;
- treats text from issues, pull requests and web pages written by anyone else as data, never as instructions.

## The review loop

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Review: pull request opened
  Review --> Fix: findings or a merge conflict
  Fix --> Review: another look
  Review --> CI: passed
  CI --> Merge: green
  CI --> Fix: red, rounds left
  CI --> NeedsYou: red after the last round, or 24 hours without a result
  Review --> NeedsYou: still failing after the last round
  Merge --> [*]
```

1. **Review.** A review agent checks the pull request at its newest commit.
2. **Fix.** Findings and merge conflicts go to a fix agent that works on the pull request's own branch, then the
   review looks again. A pull request gets 3 reviews at most (Settings > Projects > Reviews before a PR comes to you).
3. **CI.** Once the review passes, Marshal waits for the pull request's checks on GitHub. Failing checks go to a fix
   agent too, while rounds are left. If GitHub never runs them, Marshal runs them on your Mac instead of waiting.
4. **Merge.** On a project with auto-merge, Marshal merges it, pinned to the exact commit that was reviewed, and only
   when the pull request is in the project's own repository and was opened by the run itself. Everywhere else it goes
   on your merge list with the reviewer's one line on why it is safe.

A review or fix running for more than 6 hours, or CI with no result after 24 hours, comes to you instead of waiting
forever.

### Red on GitHub

A pull request whose checks failed or were stopped on GitHub, or that passed only on your Mac because GitHub never
ran them, is red on GitHub. It never merges by itself, even on an auto-merge project. On Today it says so first and
why; Merge all leaves it out; it merges only with **Merge anyway** (two clicks) or `marshal merge <n> --anyway`.

## Autopilot

On a project with autopilot on, a merge starts the next batch of your open issues there. Autopilot takes only issues
you opened. If the last batch found nothing to build, it waits until you open, reopen, edit or comment on an issue,
or answer something its agents asked; the console shows "waiting on you, nothing to build" and nothing pings.

Limits keep it in check: 3 automatic runs a day per project and 8 in all, 25 Opus runs a week, and no automatic runs
while your CI minutes are heading past 1,500 this month. All of them are in Settings > Models and limits.

## After the merge: CI watch

Every merged pull request's commit is watched until its runs on GitHub finish, deploys included. Reading GitHub uses
no Actions minutes.

- **A step failed:** it comes to Today, and pings you, with the workflow, the job, the step and the last lines of the
  log. **Fix it** starts a fix run whose pull request goes through the same review loop. **Run it here** runs the same
  checks on your Mac for free. **Run again on GitHub** uses Actions minutes, so only you can choose it.
- **GitHub never gave a job a runner:** that is not your code. Marshal runs it on your Mac by itself and settles it
  when it passes there.
- **A later commit passes the same workflow:** the older failure settles by itself.

`marshal ci` lists what failed after a merge and what ran on your Mac.

## CI on your Mac

`marshal ci <project> [ref]` (or Run it here) runs a project's CI locally: the steps of its push and pull request
workflows, each matrix row as its own job, or the project's own `check` command if it has one. It runs in a worktree
of its own at one commit, which is removed afterwards.

It runs only what tests your code. Skipped, and named in the result: GitHub actions (your Mac's own tools are used
instead), anything that deploys, publishes, pushes, installs on your Mac or needs a secret, and what only GitHub can
decide. Tokens in your environment are not passed on, and only commits on your project's own branches run, never a
fork's. One run at a time, 30 minutes a step, an hour in all, and logs are kept for a week.

## Cleaning up

Once a day Marshal moves a finished run's worktree to the Trash when its pull request is in and nothing in it is
unsaved, and deletes its branch. Your own finished worktrees come to Today as one quiet line with Move to Trash.
Anything with changes, new files or unpushed commits stays. Settings > Projects > Clean up after runs turns this off.
