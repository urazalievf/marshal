# Getting started

This page picks up after the install steps in the [README](../README.md). By the end of it Marshal knows your
projects, the chief is running, and you know where to look each morning.

## 1. Check that everything is connected

```
marshal doctor
```

It checks Claude Code, the GitHub CLI, tmux, the background jobs, the helper app for Calendar, Reminders and Mail,
your notes folder and your connectors. It makes no model call, so it costs nothing. Every line that is not green
comes with the one step that fixes it. The same list is in the console under Settings > Connections.

## 2. Tell Marshal about your projects

`marshal setup` writes a first project list from your projects folder. It lives in
`~/Library/Application Support/marshal/projects.json`; `projects.example.json` in this repository shows every field.

```json
{
  "id": "shop",
  "name": "Shop",
  "aliases": ["store"],
  "kind": "code",
  "path": "~/Projects/shop",
  "repo": "your-github-name/shop",
  "active": true,
  "autopilot": true,
  "locked": true,
  "rules": ["Never deploy. The pull request is the only output."]
}
```

| Field | What it does |
|---|---|
| `id`, `name`, `aliases` | How you and the chief name it. "store: fix the cart total" goes to Shop. |
| `kind` | `code` for a GitHub repository, `vault` for a notes folder agents may read. |
| `path`, `repo` | The folder on your Mac and its GitHub repository. |
| `active` | Off means parked: no runs, no reviews, no merges. |
| `autopilot` | After a merge, start the next batch of your open issues by itself. |
| `autoMerge` | Merge pull requests that passed review and CI without asking you. |
| `locked` | Never auto-merge, whatever else is set. Only you can merge, and people you share with cannot send work there. |
| `ownerOnly` | People you share with cannot send work there, but auto-merge still follows `autoMerge`. |
| `rules` | Lines every agent in that project must follow. |
| `check` | A command that tests the project on your Mac, used instead of its GitHub workflows. |
| `hub` | A note in your notes folder about the project, which the planner reads each morning. |

Start careful: leave `autoMerge` off everywhere for the first week, watch what the reviews catch, then turn it on
for the projects where a bad merge is cheap to undo. The switches are also on the Projects page.

## 3. Write your priorities

The Priorities tab, under Plan and PRs, edits `brief.md` in your notes folder (`Projects/Marshal/brief.md`). The
planner reads it every morning before it lines up work, so a few plain lines go a long way:

```
- Shop: the holiday sale starts Dec 20. Nothing that touches prices after Dec 18.
- Website: the pricing page is the priority this week.
- Keep reviews small; one feature per pull request.
```

## 4. Meet the chief

The chief is a Claude Code session that runs in tmux and hands work to agents. You can reach it three ways:

- **The console:** the Chief page at http://localhost:4100/chief.
- **Terminal:** `tmux attach -t marshal` (detach again with Ctrl+B, then D).
- **Your phone:** the chief runs with Remote Control, so it appears in the Claude app on your phone as "Marshal".

Short messages are fine and expected:

```
store: the cart total ignores the discount code
go                      approve the whole morning plan
approve 1 3             approve tasks 1 and 3
merge all               merge everything reviewed and green
what happened today
```

`marshal up` starts the chief if it is not running; `marshal chief` tells you whether it is up and waiting on you.

## 5. Your first day

- **6:30 AM:** the planner lines up at most eight tasks from your open issues, the brief and recent runs, and asks at
  most three questions only you can answer. Nothing starts until you approve. "Plan again" on the Plan and PRs page
  does it now.
- **During the day:** each approved task becomes a GitHub issue, then an agent works on it in its own worktree and
  opens one pull request. A second agent reviews it. What needs you shows up on Today.
- **6:00 PM:** the evening report says what got done, what is ready to merge and what still runs.

Both times are in Settings > General. If you want to stop everything at once, Settings > General > Pause everything
stops every agent and model call; you can still look around and change settings.

## 6. Drop work in from anywhere

Your notes folder has an inbox, `Projects/Marshal/inbox.md`. Any line written as an open task is sorted to the right
project on the next check and sent as a run:

```
- [ ] store: the coupon field is too narrow on phones
- [ ] site: add the new office address to the footer
```

What cannot be sorted stays on Today with the reason. If your notes folder syncs to your phone, this is the quickest
way to hand over work on the go.

## 7. Reach it from your phone (optional)

- **Pings:** Marshal sends through the bot of Claude Code's Telegram channel. It reads the bot token from
  `~/.claude/channels/telegram/.env` and your chat from `access.json` in the same folder (set `telegramDir` in
  `config.json` if yours is elsewhere), then Settings > Notifications > Telegram turns it on. macOS notifications work
  without any setup. Quiet hours and a once-a-day digest are in the same section.
- **The console on your phone:** turn on Settings > Sharing. It opens the console to your home Wi-Fi, and to your own
  devices anywhere once Tailscale runs on the Mac. On a phone the sidebar becomes a tab bar. See
  [Sharing and privacy](sharing-and-privacy.md).

Next: [the console, page by page](console.md).
