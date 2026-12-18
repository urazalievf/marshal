# Sharing and privacy

Marshal runs on your Mac and keeps its data there. This page covers who else can open the console, what they see,
and what leaves your Mac.

## Sharing the console

Sharing is off at first: only a browser on the Mac itself can open the console. Settings > Sharing > Open Marshal to
your phone and family changes that:

- **Where:** your home Wi-Fi (recognized by its router, so a café network never counts) and, once Tailscale runs on
  the Mac, your own devices anywhere.
- **How people sign in:** you make a link for each person in Settings > Sharing. It works once, for one day, and the
  device keeps its session until you remove it. There are no passwords, so none can leak or be guessed. Your own
  phone signs in the same way.

Each person has a role and a set of areas:

| Role | Can |
|---|---|
| Owner | everything, like you |
| Manager | see and act in their areas: answer questions, mark items done, add deadlines; with Projects, also approve the plan, send work, stop runs and merge (never in a locked project, and never Merge anyway) |
| Viewer | see their areas, change nothing |

Areas are Projects, Home, Money and Calendar, and the private Mail, Career, Health and Coach. A new person starts with
the first four. Whatever you give them, some things stay with owners: the chief, the Priorities tab, Budget, Settings,
Sharing, Marshal's own alerts, and work and merges in projects marked `locked` or `ownerOnly`.

On the Map, people you share with see the Work and On its own branches, never the Life agents. When a
person you share with answers a question, it is recorded with their name, and the chief treats it as their choice:
it proposes next steps to you and waits for your yes.

## What stays on your Mac

- Marshal's data: `~/Library/Application Support/marshal` (runs, pipelines, life items, money accounts and
  transactions, settings, the people you share with). Never in iCloud or another cloud drive.
- Your notes folder: the brief, the inbox and the decisions note (`Projects/Marshal/decisions.md`), where every answer,
  approval and merge is kept with who made it and when. Settings > General > Keep decisions in the vault turns the
  note off.
- Finished life items, coach messages and the activity log are deleted after 90 days (Settings > Privacy and data >
  Keep life data for).

## What leaves your Mac

- **Model calls.** What an agent reads for a run is sent to Claude through Claude Code, under your own account, as in
  any Claude Code session. Settings > Activity log lists each call and what it read.
- **GitHub.** Agents push branches and open pull requests in your repositories through the GitHub CLI; Marshal reads
  pull requests, checks and runs the same way.
- **Pings.** Telegram and macOS notifications, if you turn them on. Questions on money, career, health and family go
  out as a count only unless you turn on Private text in pings.

Nothing else. Marshal has no cloud service of its own, no account to create and no analytics.

## What agents may read

Settings > Privacy and data has a switch for each source: Mail (and whether message text or archived mail is read,
which accounts to leave out and which senders never to read), Calendar, Reminders, Money, and the note folders for
work and career, contracts (notes ending in `.secret` under your Work folder), health, immigration and finance. A
switch that is off means no agent reads that source at all. The chief picks up a changed switch after a restart, and
Marshal tells you when one is needed.

Project agents never get tools that send mail, pay, trade, post or act in your browser, and never read your private
note folders. `offLimits` in `config.json` keeps chosen connectors away from them entirely; see the
[README](../README.md#your-settings).

## Looking at it with others around

Settings > Display > Hide amounts of money blurs every amount in the console, and Blur mail, coach and career text
does the same for private text. Both are for the screen only; nothing is changed.
