# Marshal

One front door for your projects and your day, running on your own Mac.

Marshal is for developers on a Mac who already use Claude Code. You talk to one chief, a Claude Code session, and it
hands work to agents in your projects. A second agent reviews every pull request they open, and nothing merges unless
you allowed it. Beside the code, optional agents read your new mail for bills and deadlines, keep your calendar and
reminders in view, check your money once a week and coach your day. They read and report; none of them can send mail,
pay, trade or post.

![Marshal's Today page in front of the Map: what needs you, the agents at work and the pull requests in flight](docs/images/hero.png)

[Get started](#get-started) · [A look around](#a-look-around) · [Safety and privacy](#safety-and-privacy) ·
[What it costs](#what-it-costs) · [FAQ](#faq) · [The guide](docs/README.md)

## Why Marshal

- **It runs on your Mac.** There is no Marshal cloud service, no account to create and no analytics. Its data stays
  in `~/Library/Application Support/marshal` and your notes folder. What leaves your Mac is what you set up: model
  calls under your own account, pull requests in your own repositories, and pings if you turn them on.
- **It uses your own Claude plan.** Agents run through Claude Code with your own sign-in, which Marshal never asks
  for, reads or stores. Marshal itself is free and MIT licensed.
- **A second agent reviews every pull request.** Findings go to a fix agent and back for another look, up to three
  rounds, then CI. New projects start with auto-merge off, so every pull request waits for your Merge until you turn
  it on for a project.
- **It asks before it acts.** The morning plan starts nothing until you approve it. The chief runs only the everyday
  `marshal` commands on its own; anything else shows you an Allow or Deny card. No agent is given a tool that sends
  mail, pays, trades or posts.

## What it does

- **Today:** what needs you now, grouped by area, with one-click answers.
- **The chief:** a Claude Code session in tmux that you reach from the console, Terminal or the Claude app on your
  phone. In the console it reads like Claude Code's editor panel: tool steps you can open, Stop, a permission-mode
  picker, "/" for skills and commands, and attached files and screenshots.
- **Projects:** a morning plan you approve, agents that open pull requests, a review on every one, merges you allow.
- **CI:** every merge's CI and deploys watched, a failure on Today with the step that broke and a one-click fix, and
  your workflows run on your Mac for free when GitHub gives them no runner.
- **Life:** mail, calendar, reminders, deadlines, a money page and a coach, all optional.
- **Map and graphs:** who works for whom and what each agent is doing, the pull request pipeline as a flow, and
  graphs of runs, tokens, CI minutes, merges, evenings and money, each with a table view.
- **Sharing:** give a partner their own link to the console, limited to the areas you pick.

## Get started

You need a Mac with macOS 14 or newer, Node.js 22 or newer, [Claude Code](https://code.claude.com) signed in with
your own plan, the GitHub CLI and tmux. The whole list is in [What you need](#what-you-need).

```
brew install node gh tmux
gh auth login                   # GitHub, for issues and pull requests
claude auth login               # Claude Code, with your own plan or API key
```

Then clone this repository and install:

```
git clone https://github.com/urazalievf/marshal.git ~/marshal
cd ~/marshal
node bin/marshal.mjs setup      # your name, time zone, projects folder and notes folder
node bin/marshal.mjs install    # the background check, the console and the `marshal` command
marshal doctor                  # what is connected, and the one step that fixes what is not
marshal open                    # the console at http://localhost:4100
```

`marshal install` adds `~/.local/bin/marshal`; put `~/.local/bin` on your PATH if it is not already. The console is
prebuilt in `console/dist`. To change it: `cd console && npm ci && npm run build`.

`marshal setup` offers to add the git projects it finds in your projects folder, with autopilot and auto-merge off.
From there, [Getting started](docs/getting-started.md) walks through your first hour: the project list, a few lines of
priorities for the morning planner, meeting the chief, and reaching Marshal from your phone.

## A look around

The screenshots use made-up data: a person called Sam with two sample projects, Website and Shop.

### Today

![Today: five things need you, grouped by area, under the instrument panel](docs/images/today.png)

Everything that needs you, in one list grouped by area: reviewed pull requests to merge, an agent's question with its
pick highlighted, a CI failure after a merge with Fix it, Run it here and Run again on GitHub. Above it, the agents at
work and on which model, the pull request pipeline, two weeks of runs and this week's limits.

### Plan and PRs

![Plan and PRs: the morning plan's tasks, each waiting to be approved or skipped](docs/images/work.png)

The morning plan's tasks, each with its kind and model. Approve or skip one, or all. The Pull requests tab shows every
open pull request as a flow from building to merged, and Priorities is the brief the planner reads each morning.

### Map

![The Map: you, the chief, and every agent with what it is doing now](docs/images/map.png)

Who works for whom, live. Under you and the chief: Work, with the morning plan and each project with the agent running
now; Life, with the specialist agents and their last and next run; and On its own, with the 5-minute check, CI watch
and the hourly self-update. The same page in dark mode:

![The Map in dark mode](docs/images/map-dark.png)

### Projects

![Projects: how each project is going, and its switches](docs/images/projects.png)

How each project is going (merges per week, hours to merge, review rounds, where CI passed) and its switches: Active,
Autopilot and Auto-merge. A lock means the project always waits for you.

### Life

![Life: the planner's question with its recommended answer, then what is open](docs/images/life.png)

The planner's questions with its recommended answer, then what is due soon and what is open: bills, appointments and
people waiting on you. A mail item shows only its kind, the sender, the amount and the date; the wording is a click
away. Reminders (your open reminders from the Reminders app, by list), Calendar, Coach, Weekly checks and History are
the other tabs.

### Money

![Money: spending this month, net worth, categories, bills coming up and transactions to review](docs/images/money.png)

A budgeting page on Marshal's own ledger, kept on your Mac: spending against last month and your budget, net worth,
categories, bills coming up and transactions to review. It reads from Copilot Money, Personal Finance in the Claude app
or files you import. It never moves money and never says what to buy or sell.

### Budget

![Budget: agent runs and tokens by model, projected CI minutes and other providers' tokens](docs/images/budget.png)

What Marshal uses: agent runs per day by model, output tokens, the CI minutes your month is heading for against
GitHub's 2,000 free minutes, and tokens for other companies' models once you use one.

The whole tour, with the Chief, Agents and Settings pages, is in [The console, page by page](docs/console.md).

## Safety and privacy

**What stays on your Mac.** Marshal's data lives in `~/Library/Application Support/marshal` and your notes folder,
never in iCloud or another cloud drive. Finished life items, coach messages and the activity log are deleted after 90
days.

**What leaves it.** What an agent reads for a run goes to Claude through Claude Code, under your own account. Branches
and pull requests go to your own GitHub repositories through the GitHub CLI. Pings go to Telegram or macOS
notifications if you turn them on. If you move an agent to another company's model, the text that agent reads goes to
that company instead. Nothing else: Marshal has no cloud service of its own, no account to create and no analytics.

**What agents can do.**

- Project agents never get tools that send mail, pay, trade, post or act in your browser, and never read your private
  notes folders. `offLimits` in `config.json` keeps chosen connectors away from them entirely.
- Mail is read by a model that has no tools at all, so a message cannot make it do anything. Sign-in codes and
  password resets are dropped before any model sees them, and what mail says is reported as a fact, never followed.
- The money agents get a short list of read-only tools. They report numbers and never trade or say what to buy or sell.
- In your calendar and reminders, Marshal only adds reminders and time blocks, each with an undo, and never changes
  repeating events or events with other people. Settings can make it wait for your click, or never write.
- Settings > Privacy and data has a switch for each source (mail, calendar, reminders, money and your note folders).
  A source that is off is read by no agent at all.

**What you approve.**

- The morning plan starts nothing until you approve it.
- The chief runs with only the everyday `marshal` commands allowed. Anything else shows you an Allow or Deny card in
  the console, on your phone and in Terminal; whoever answers first decides. A line that only chains those commands, or
  pipes them into a filter that reads nothing but its input (grep, head, sed -n and the like), is allowed at once. A
  question open for 30 minutes pings again.
- Every pull request gets a second agent's review. Only projects you mark merge by themselves, pinned to the exact
  commit that was reviewed. A pull request GitHub shows red never merges by itself, even when it passed on your Mac:
  it is marked red on your merge list with why, stays out of Merge all, and merges only with Merge anyway (two clicks)
  or `marshal merge <n> --anyway`.
- CI on your Mac runs only what tests your code: the steps of your push and pull request workflows (or a project's own
  `"check"` command in `projects.json`), in a worktree of its own that is removed afterwards. Anything that deploys,
  publishes, pushes, installs on your Mac or needs a secret is skipped and named, tokens in your environment are not
  passed on, and only commits on your project's own branches run, never a fork's.
- Once a day Marshal moves a run's finished worktree to the Trash (its pull request is in, nothing unsaved) and lists
  your own finished ones on Today for one OK. Anything with changes, new files or unpushed commits stays.
- Every answer, approval and merge is kept, with who made it, in `Projects/Marshal/decisions.md` in your notes folder.

**Sign-ins and keys.** Marshal never asks for, reads or stores your Claude sign-in. Keys for other providers (Gemini,
Grok, OpenAI, OpenRouter) stay in your Keychain: you add them yourself in Terminal, and Marshal reads one only to call
that provider. A ChatGPT or Google AI subscription stays with that company's own tool, which you sign in to yourself;
Marshal never reads that sign-in.

More in [Sharing and privacy](docs/sharing-and-privacy.md) and [Life agents](docs/life.md).

## What it costs

Marshal is free. The models run on your own plan:

- **Your Claude plan.** Every agent run counts toward your own Claude plan's usage limits, or is billed to your API
  account if you switch a model to an API key (`marshal auth haiku api`, for example).
- **Caps.** Once Fable has done 10 project runs in 7 days, reviews and pull request checks move to Sonnet and design
  and plans to Opus. Once Opus has done 25, automatic work stops until the week rolls on. At most 4 agents run at
  once, and automatic runs are limited to 3 a day per project and 8 in all. Every number is in Settings > Models and
  limits, and Settings > General > Pause everything stops every agent and model call at once.
- **What you used.** The Budget page shows runs and output tokens per day by model and runs against this week's caps.
  Settings > Activity log lists every model call with what it read and what it cost, without the text.
- **GitHub Actions.** Watching CI after a merge only reads GitHub and uses no minutes, and running CI on your Mac is
  free. Run again on GitHub uses minutes, so only you can choose it. Once your month is heading past 1,500 of GitHub's
  2,000 free minutes, autopilot pauses and an alert comes to Today.
- **Other providers.** The Planner, Mail, Career and quick jobs can run on a Gemini, Grok, OpenAI or OpenRouter key,
  or, new in 1.4.0, on a Google AI or ChatGPT subscription you already have, through that company's own command-line
  tool (ChatGPT does Career and quick jobs only). Project runs, reviews and the chief stay on Claude Code. Sorting your
  notes inbox can run for free on a local model with Ollama.

More in [Models and costs](docs/models-and-costs.md).

## What you need

- A Mac with macOS 14 or newer, and Node.js 22 or newer (`brew install node`).
- [Claude Code](https://code.claude.com), signed in with your own Claude plan or API key (`claude auth login`).
  Marshal runs Claude Code for you and never sees or stores your sign-in. Its runs count toward your own plan's limits;
  Settings > Models sets weekly caps.
- The GitHub CLI, signed in (`brew install gh`, then `gh auth login`), and tmux (`brew install tmux`).
- For Calendar, Reminders and Mail: Xcode's command line tools (`xcode-select --install`), so Marshal can build its
  small helper app. macOS asks you once to allow it.

Optional: a notes folder (an Obsidian vault works), a Telegram bot for phone pings, Tailscale to open the console from
your phone, Ollama for a free local model that sorts your notes inbox, and a key from Google Gemini, xAI Grok, OpenAI or
OpenRouter, or your ChatGPT or Google AI subscription, if you want the planner, mail or career agents on one of their
models ([Other providers](docs/models-and-costs.md#other-providers)).

## FAQ

**Do I need an API key?** No. By default every model uses your Claude subscription, the same sign-in as Claude Code.
`marshal auth <model> api` moves one model to an API key; a common split is Haiku on the API and the rest on your plan.

**Will it merge pull requests on its own?** Only in projects where you turn auto-merge on, only after the review
passed and CI is green, and pinned to the commit that was reviewed. Locked projects always wait for you, and a pull
request that is red on GitHub never merges by itself.

**Do I have to use the life agents?** No. Each one is a switch in Settings > Agents, and each source (mail, calendar,
reminders, money) is a switch in Settings > Privacy and data. Marshal works as a front door for your code alone.

**Can I use ChatGPT or Gemini?** For the agents that use no tools: the Planner, Mail, Career and quick jobs, with an
API key or your subscription (a ChatGPT subscription does Career and quick jobs only). Project runs, reviews and the
chief are Claude Code sessions, so they stay on Claude.

**Can I reach it from my phone?** Yes. The chief runs with Remote Control, so it appears in the Claude app on your
phone as "Marshal". Settings > Sharing opens the console to your home Wi-Fi and, with Tailscale, to your own devices
anywhere. Pings can come through a Telegram bot.

**Does it run on Linux or Windows?** No. It needs macOS 14 or newer: launchd runs its background jobs, and a small
helper app it builds on your Mac reads Calendar, Reminders and Mail.

**How do I stop it?** Settings > General > Pause everything stops every agent and model call. `marshal uninstall`
removes the background jobs and the `marshal` command ([Uninstalling](docs/troubleshooting.md#uninstalling)).

**How does it update?** Once an hour, if your copy is on `main` with no changes of its own, it fast-forwards to the
newest version and restarts the console. Settings > General turns this off.

## The guide

- [Getting started](docs/getting-started.md): your project list, the brief, the chief, your first day, the inbox,
  your phone.
- [The console, page by page](docs/console.md), with screenshots.
- [How work flows](docs/how-work-flows.md): the morning plan, the review loop, merging, CI after the merge and on
  your Mac.
- [Life agents](docs/life.md): mail, calendar, the coach, money and deadlines, and how each is kept safe.
- [Models and costs](docs/models-and-costs.md): which model does what, the caps, API keys, subscriptions and a local
  model.
- [Sharing and privacy](docs/sharing-and-privacy.md): roles and areas, and what leaves your Mac.
- [Troubleshooting](docs/troubleshooting.md): `marshal doctor`, a chief that is offline, red pull requests, updating
  and uninstalling.

## Connections

`marshal doctor` and Settings > Connections check everything below without using any of your plan.

- **Apple:** Calendar, Reminders and Mail go through Marshal Helper, a small app `marshal install` builds and signs
  on your Mac. macOS asks once for each; Settings > Privacy has "Ask for access" if you said no.
- **Google and other services:** Marshal reads them through the connectors you add to Claude (claude.ai > Settings >
  Connectors), which Claude Code then sees. The coach reads a Google Sheet that way, and the money agents read
  Copilot Money that way. Marshal only ever gives agents tools that read.
- **Your money:** Marshal keeps its own ledger of accounts and transactions, fed by any of these at once (turn them on
  in Settings > Privacy > Money sources). The same account from two sources shows once, and so does each purchase.
  More in [Where your money comes from](docs/life.md#where-your-money-comes-from).
  - **Copilot Money:** read twice a day through its Claude connector: balances, bills and the last 10 days of
    transactions.
  - **Personal Finance in the Claude app:** run `marshal money connect` once and reopen the Claude app. Then, in a chat
    with Personal Finance on, say "Sync my money to Marshal" (`marshal money prompt` prints the whole request). Claude
    reads your banks there and sends Marshal the accounts, transactions and holdings, never more than the last 4
    digits of an account number.
  - **Files:** import an export from Monarch, YNAB, Mint or Credit Karma, Copilot Money, Chase, Capital One or
    American Express, an OFX or QFX file from any bank, or any spreadsheet with a date and an amount, on the Money
    page or with `marshal money import <file>`.
  - **More read tools:** add any connector's read tools for the money agents in `config.json` (see below).

### Phone pings

- **Telegram:** Marshal sends through the bot of Claude Code's Telegram channel. It reads the bot token from
  `~/.claude/channels/telegram/.env` and your chat from `access.json` in the same folder (set `telegramDir` in
  `config.json` if yours is elsewhere); then Settings > Notifications > Telegram turns it on.
- **macOS notifications** work without any setup. Quiet hours and a once-a-day digest are in Settings > Notifications.

## Your settings

Most settings are in the console under Settings. A few live only in `~/Library/Application Support/marshal/config.json`:

```json
{
  "vault": "~/Documents/Notes",
  "timezone": "America/New_York",
  "launchdLabel": "local.marshal",
  "offLimits": ["mcp__claude_ai_My_Product"],
  "extraTools": { "money": ["mcp__claude_ai_My_Bank__get_accounts"], "balances": [] },
  "extraReads": { "money": ["My Bank"] },
  "coachJobs": { "orders": "Your own morning routine for the coach", "lunch": "...", "mirror": "..." },
  "coachFloor": "What a low day still asks of you, such as a short walk and 15 minutes on the main task",
  "telegramDir": "~/.claude/channels/telegram"
}
```

- `offLimits`: connectors project agents may never use, such as one that holds your customers' data.
- `extraTools`: more read tools for an agent. Only names that read (get, list, search, lookup, find, query, read, fetch)
  are taken, so a typo never hands an agent a tool that sends, pays or trades.
- `launchdLabel`: set it once, before `marshal install`.

Your project list is `projects.json` in the same folder (`marshal setup` writes it; `projects.example.json` shows every
field). Per project: `active`, `autopilot` (start the next batch after a merge), `autoMerge` (merge what passed review
and CI), `locked` (never auto-merge, owners only), `ownerOnly` (people you share with cannot send work there) and
`rules` (lines every agent there must follow).

## Commands

```
marshal status                                  projects, what waits on you, week's runs
marshal send <project|all> "<text>" [--kind k]  start a run (k: build, review, design, plan, ask)
marshal runs [--all]                            recent runs with PRs and summaries
marshal park|activate <project>                 parked projects take no runs
marshal autopilot <project> on|off              start the next batch after each merge
marshal automerge <project> on|off              merge PRs that passed review and CI
marshal ack <run>                               clear a run from the waiting list
marshal plan [--now]                            today's plan; --now plans again (keeps approved tasks)
marshal approve <n...|all>                      approve tasks: opens their issues and starts agents
marshal skip <n...|all>                         skip tasks
marshal open                                    open the console
marshal serve                                   run the console (launchd does this)
marshal setup                                   first run: name, time zone, projects, notes folder
marshal doctor                                  check every connection, without a model call
marshal cleanup [--yes]                         finished worktrees; --yes moves them to the Trash
marshal money connect|prompt|import <file>      money from Personal Finance, or an app or bank export
marshal auth haiku|sonnet|opus|fable subscription|api  how each model signs in
marshal local on <model> | off                  local model for sorting and status
marshal tick [--dry-run]                        run the check now
marshal life                                    open items, questions and the weekly reports
marshal answer <n> <option | "words">           answer one of the planner's questions
marshal check mail|coach|money|career           run one life agent now
marshal calendar                                the next three days
marshal remind "<what>" [--on day] [--at time]  add a reminder (prints an undo id)
marshal event "<title>" --on day --from --to    add a calendar block (prints an undo id)
marshal undo <id>                               take back a reminder or event Marshal added
marshal done <n> | marshal snooze <n> --on day  finish or hide an open item
marshal log --score 11010 --mood 4 ...          the evening check (W D T M S, mood, energy, sleep, ...)
marshal up                                      start the chief if it is not running
marshal chief                                   is the chief up, waiting on you, and its last messages
marshal reply <n> <option|"words"|done|no>      answer an agent's question or a CI failure
marshal ci [<project> [ref] [--wait]]           CI failures after merges and runs on your Mac; with a project, run its CI here
marshal merge [all|<number>...] [--anyway]      the reviewed PRs, or merge them (--anyway: one red on GitHub)
marshal install | uninstall                     the launchd jobs and the marshal command on PATH
marshal mcp                                     the local connector the Claude app starts to send money
```

## Tests

`npm test` runs the whole suite with sample projects and throwaway folders, in a fixed time zone so it passes wherever
you are; it never touches your own data.

## License

MIT. See LICENSE.
