# Marshal

One front door for your projects and your day, running on your own Mac.

You talk to one chief. It hands work to agents in your code projects, has a second agent review every pull request,
merges only what you allow, and keeps a short list of what needs you. Beside the code, small agents read your new
mail for bills and deadlines, keep your calendar and reminders in view, check your money once a week and coach your
day. Everything waits for your OK before it leaves your Mac: Marshal never sends mail, pays, trades or posts.

- **Today:** what needs you now, grouped by area, with one-click answers.
- **The chief:** a Claude Code session in tmux that you reach from the console, Terminal or the Claude app on your phone.
- **Projects:** a morning plan you approve, agents that open PRs, a review on every PR, merges you allow.
- **CI:** every merge's CI and deploys watched, a failure on Today with the step that broke and a one-click fix, and
  your workflows run on your Mac for free when GitHub gives them no runner.
- **Life:** mail, calendar, reminders, deadlines, a money page and a coach, all optional.
- **Map and graphs:** see who works for whom and what each agent is doing, the pull request pipeline as a flow, and
  graphs of runs, tokens, CI minutes, merges, evenings and money, each with a table view.
- **Sharing:** give a partner their own link to the console, limited to the areas you pick.

![The Map: you, the chief, and every agent with what it is doing now](docs/images/map.png)

New here? The [guide](docs/README.md) walks through your first hour, every page of the console, how a pull request
moves from plan to merge, the life agents, what it costs and what to do when something looks wrong.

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
OpenRouter if you want the planner, mail or career agents on one of their models
([Other providers](docs/models-and-costs.md#other-providers)).

## Install

```
git clone <this repository> ~/marshal
cd ~/marshal
node bin/marshal.mjs setup      # your name, time zone, projects folder and notes folder
node bin/marshal.mjs install    # the background check, the console and the `marshal` command
marshal doctor                  # what is connected, and the one step that fixes what is not
marshal open                    # the console at http://localhost:4100
```

`marshal install` adds `~/.local/bin/marshal`; put `~/.local/bin` on your PATH if it is not already. The console is
prebuilt in `console/dist`. To change it: `cd console && npm ci && npm run build`.

## Connections

`marshal doctor` and Settings > Connections check everything below without using any of your plan.

- **Apple:** Calendar, Reminders and Mail go through Marshal Helper, a small app `marshal install` builds and signs
  on your Mac. macOS asks once for each; Settings > Privacy has "Ask for access" if you said no.
- **Google and other services:** Marshal reads them through the connectors you add to Claude (claude.ai > Settings >
  Connectors), which Claude Code then sees. The coach reads a Google Sheet that way, and the money agents read
  Copilot Money that way. Marshal only ever gives agents tools that read.
- **Your money:** pick the source in Settings > Privacy.
  - **Copilot Money:** read twice a day through its Claude connector.
  - **Personal Finance in the Claude app:** run `marshal money connect` once and reopen the Claude app. Then, in a chat
    with Personal Finance on, paste the prompt from `marshal money prompt` (or "Copy prompt for Claude" on the Money
    page). Claude reads your banks there and sends Marshal only the numbers.
  - **CSV:** import a bank export on the Money page or with `marshal money import <file.csv>`: a Balance column for
    accounts, or Date and Amount columns for spending.
  - **More read tools:** add any connector's read tools for the money agents in `config.json` (see below).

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

## How it keeps you safe

- It runs on your Mac. Your data stays in `~/Library/Application Support/marshal` and your notes folder.
- Agents run through Claude Code with your own sign-in. Marshal never asks for, reads or stores your Claude sign-in.
  Keys for other providers (Gemini, Grok, OpenAI, OpenRouter) stay in your Keychain: you add them yourself in
  Terminal, and Marshal reads one only to call that provider.
- Mail is read by a model that has no tools at all, so a message cannot make it do anything. What mail says is
  reported as a fact, never followed.
- Project agents never get tools that send mail, pay, trade, post or act in your browser, and never read your private
  notes folders. Every pull request gets a second agent's review; only projects you mark merge by themselves.
- The chief runs with only the everyday `marshal` commands allowed. Anything else shows you an Allow or Deny card. A
  line that only chains those commands, or pipes them into a filter that reads nothing but its input (grep, head, sed
  -n and the like), is allowed at once, so it never waits on you for that. A question open for 30 minutes pings again.
- Worktrees: once a day Marshal moves a run's finished worktree to the Trash (its pull request is in, nothing unsaved)
  and lists your own finished ones on Today for one OK. Anything with changes, new files or unpushed commits stays.
- CI on your Mac runs only what tests your code: the steps of your push and pull request workflows (or a project's own
  `"check"` command in `projects.json`), in a worktree of its own that is removed afterwards. Anything that deploys,
  publishes, pushes, installs on your Mac or needs a secret is skipped and named, tokens in your environment are not
  passed on, and only commits on your project's own branches run, never a fork's. Running a failed run again on GitHub
  uses your Actions minutes, so only you can choose it.
- A pull request GitHub shows red never merges by itself, even when it passed on your Mac: it is marked red on your
  merge list with why, stays out of Merge all, and merges only with Merge anyway (two clicks) or `marshal merge <n>
  --anyway`.
- Every answer, approval and merge is kept, with who made it, in `Projects/Marshal/decisions.md` in your notes folder.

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
marshal money connect|prompt|import <csv>       money from Personal Finance or a CSV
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
marshal mcp                                     the local connector the Claude app starts for money numbers
```

## The guide

- [Getting started](docs/getting-started.md): your project list, the brief, the chief, your first day, the inbox,
  your phone.
- [The console, page by page](docs/console.md), with screenshots.
- [How work flows](docs/how-work-flows.md): the morning plan, the review loop, merging, CI after the merge and on
  your Mac.
- [Life agents](docs/life.md): mail, calendar, the coach, money and deadlines, and how each is kept safe.
- [Models and costs](docs/models-and-costs.md): which model does what, the caps, API keys and a local model.
- [Sharing and privacy](docs/sharing-and-privacy.md): roles and areas, and what leaves your Mac.
- [Troubleshooting](docs/troubleshooting.md): `marshal doctor`, a chief that is offline, red pull requests, updating
  and uninstalling.

## Tests

`npm test` runs the whole suite with sample projects and throwaway folders, in a fixed time zone so it passes wherever
you are; it never touches your own data.

## License

MIT. See LICENSE.
