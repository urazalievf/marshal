# The console, page by page

The console is at http://localhost:4100 (`marshal open`). It refreshes by itself; Marshal checks everything every 5
minutes, and the time of the last check is at the bottom of the sidebar. ⌘K (Ctrl+K) jumps to any page or starts the
morning plan. Every chart has a table button in its corner that shows the same numbers as rows.

## Today

![Today](images/today.png)

At the top, a dark instrument panel reads the whole desk at a glance: how many things need you (by area), which
agents are working and on which model, where your pull requests are in the pipeline and how many merged today, agent
runs over the last two weeks, and this week's run limits. Beside the list, on a wide screen: who is working now, what
is next on your calendar, and what merged lately.

Below it, everything that needs you, in one list, grouped by area (Projects, Home, Money, Calendar, and the private
Mail, Career, Health and Coach). The chips at the top filter by area. A project item starts with the project's mark
and name.

- **Reviewed, ready to merge:** pull requests that passed review. **Merge** merges one; Merge all merges every green
  one. A pull request GitHub shows red has a warning sign and says why. It only merges with **Merge anyway**, which
  needs a second click to confirm, and Merge all leaves it out.
- **Questions:** an agent or the morning planner needs a decision. The option the agent would pick is highlighted;
  one click answers and the answer goes back to the project.
- **CI after a merge:** a run that failed after you merged, with the job and step. **Fix it** starts a fix in a new
  pull request, **Run it here** runs the same checks on your Mac for free, and **Run again on GitHub** uses your
  Actions minutes.
- **Show N that can wait:** the quiet items, such as finished worktrees to clean up.

Sign-in problems, things due by tomorrow and a chief waiting for your OK always ping your phone at once. Everything
else waits here and comes together in one ping a day (1:00 PM unless you change it) and in the evening report, or
each one at once if you choose that in Settings > Notifications.

## Chief

The conversation with the chief, laid out like Claude Code's panel in an editor. Your messages sit on the right; the
chief's replies are formatted text, with a copy button on every code block. Each tool the chief uses is one line (the
tool, the file or command, a green dot when it worked, red when it failed, +/- lines for an edit); click it to see what
went in and what came back, and an edit as a small diff. Its thinking is not shown. While it works, a **Working…** line
counts the time, and **Stop** (or Escape) interrupts it the way Escape does in Terminal. A message you send while it is
busy waits, marked **Queued**, until the chief is free; **Cancel** takes it back.

The box under the conversation: **Enter** sends, **Shift+Enter** starts a new line, **⌘↑** brings back what you sent
last. The bar under it has:

- **Permission mode:** *Ask before edits*, *Edit automatically*, *Plan mode* and *Auto* (the ones your Claude Code has).
  The running chief switches the way Shift+Tab does in Terminal, and the choice is kept for its next start. Marshal
  never presses a key while the chief asks you something or while you type in its Terminal. A chief that started in
  another mode cannot reach *Plan mode* that way, so the console offers to restart it in plan mode, which starts a new
  conversation. Bypassing permissions is not offered: Marshal can be opened from your phone, so that stays a Terminal
  choice.
- **Skills and commands:** type **/** at the start of a message, or click the **/** button, for the chief's skills and
  commands (yours, the chief folder's, and those of the plugins you have on) with one line about each, plus `/compact`.
  Picking one puts `/name ` in the box.
- **Attach files:** the paperclip, dropping files on the page, or pasting a screenshot. Up to 10 files a message, 20 MB
  each. They are kept in Marshal's `chief/uploads/<day>` folder for 30 days, readable by you only and never run, and the
  message ends with an `Attached: <path>` line for each, so the chief opens them with its own tools.

On a phone the bar folds into one **+** menu. When the chief wants to run something outside the everyday `marshal`
commands, an **Allow** or **Deny** card appears above the box (and on your phone, and in Terminal); whoever answers
first decides.

## Plan and PRs

![Plan and PRs](images/work.png)

Three tabs:

- **Plan:** the morning plan's tasks. Approve or skip each one, or all at once. **Plan again** asks the planner now
  and keeps what you already approved; **New task** adds one of your own.
- **Pull requests:** every open pull request as a flow from left to right: building, in review, fixing, waiting on
  CI, to merge, merged today, CI after merge, and on its own, needs you. Click a step to list its pull requests. The
  line under the flow says how many review rounds a pull request gets and which projects merge by themselves. Below
  it, each pull request with its stage, review round and the reason when it needs you (open one for the review's
  findings and its history), then the last ten merged, with who merged them.
- **Priorities:** the brief the planner reads every morning before it picks the day's tasks and the questions it
  asks you (`brief.md` in Marshal's notes folder). Write what matters this week, what can wait, and any dates; left
  empty, the planner keeps every active project moving evenly. `/priorities` opens this tab.

How a pull request moves through these steps is in [How work flows](how-work-flows.md).

## Map

![Map](images/map.png)

Who works for whom, live. You approve plans and merges; the chief hands work out; below it are three branches:

- **Work:** the morning plan, then each code project. Projects with an agent running come first, then those with
  open pull requests, then idle and parked ones. A card shows this week's runs, its switches (auto-merge, autopilot,
  locked), its pull requests by stage, and each agent running now with its model and how long it has been going.
- **Life:** the specialist agents, each with its model, when it last ran and when it runs next. An agent you turned
  off is grey.
- **On its own:** the 5-minute check, CI watch (turns amber when a run failed after a merge) and the hourly
  self-update.

The model chips use the same colors everywhere in the console: Opus blue, Fable orange, Sonnet green, Haiku yellow.
The Map is the same in dark mode:

![Map in dark mode](images/map-dark.png)

## Agents

Every agent running now, with a live log, and the recent finished runs with their summaries and pull requests. You
can stop a running agent here.

## Projects

![Projects](images/projects.png)

- **How projects are going:** for each code project, merges per week for the last 8 weeks, merges in the last 30
  days, the median hours from opening a pull request to merging it, the average number of review rounds, where CI
  passed (on GitHub or on your Mac), and pull requests open now.
- **All projects:** the switches from your project list. **Active** off parks a project. **Autopilot** starts the
  next batch after a merge. **Auto-merge** merges what passed review and CI; a lock means the project is locked and
  always waits for you.

## Life

![Life](images/life.png)

Six tabs. A tab you can't see (someone you share with who has no Coach access, say) is left out.

- **Tasks:** the morning planner's questions under **Decide**, with its recommended answer marked ("Something else"
  lets you answer in your own words), then **Due soon** and **Open**: bills, appointments, people waiting on you and
  deadlines. Each mail item shows only what code could check (its kind, the sender, the amount and the date); open it
  to read the wording or draft a reply. The chips at the top filter by area.
- **Reminders:** your open reminders from the Reminders app, by list, soonest first, with their priority and due date.
  Tick one to mark it done in Reminders; **Undo** opens it again. Only you see this tab, and only with Reminders on in
  Settings > Privacy and data.
- **Calendar:** today and tomorrow, your deadlines (**Edit** adds tax dates, renewals and home tasks), and the
  reminders and events Marshal added, each with an undo.
- **Coach:** its latest message, the **Evening check**, and your evenings over 30 days: the five checks as a grid (a
  filled square is a yes, an outlined one a day you did not log), mood and energy from 1 to 5, and hours of sleep.
- **Weekly checks:** this week's money and career reports.
- **History:** the decisions you made and the ones Marshal logged for you.

What each life agent does is in [Life agents](life.md).

## Money

![Money](images/money.png)

One ledger from as many sources as you turn on, in tabs:

- **Overview:** this month's spending against the same days last month and your budget, as a running line; money in
  and what's left to spend; net worth with its 6-month trend; spending by category; bills coming up; transactions to
  review; and the latest transactions.
- **Transactions:** every transaction by month, with search and filters by category and account. Change a category
  in place, or open one to add a note, leave it out of spending, or tell Marshal to always use that category for the
  merchant. New transactions wait in **To review** until you mark them.
- **Budgets:** a monthly amount per category, how you're pacing against the days gone, and **Fill in from 3-month
  averages** for categories without one.
- **Recurring:** subscriptions and bills Marshal found from repeated charges, what's due in the next two weeks, money
  coming in, and ones that stopped.
- **Accounts:** net worth, assets and debts, then every account by type with its source and trend. Open one to rename
  it, change its type, hide it, merge in a duplicate, or separate a source again.
- **Investments:** investment accounts, their trend, and holdings with their gain where your source sends a cost.
- **Cash flow:** money in and spent by month, what was left over, and your savings rate.
- **Sources:** where the numbers come from. Turn on the **Claude app** (Personal Finance), **Copilot Money**, or both
  at once: the same account from two sources is matched by bank and last four digits, and each transaction is kept
  once. **Files** takes a CSV, OFX or QFX export from Monarch, YNAB, Credit Karma (Mint), Copilot, your bank or a
  spreadsheet. **Moving off Copilot Money** walks through switching without losing history.

Marshal reads numbers only: it never moves money and never says what to buy or sell. Settings > Display > Hide
amounts of money blurs every amount in the console.

## Budget

![Budget](images/budget.png)

- **Trends:** agent runs per day for 30 days by model, output tokens per day for 7 days by model, and the CI minutes
  your month is heading for, against GitHub's 2,000 free minutes.
- **Agent runs, last 7 days:** runs per model against the weekly caps.
- **Other companies' models:** tokens per day for Gemini, Grok, OpenAI and OpenRouter keys and for the ChatGPT and
  Google AI subscriptions, with the number of calls and the cost where the provider reports it (a subscription has
  none: your plan covers it). Shown once one of them has answered.
- **GitHub Actions and sign-in:** the Actions minutes this month is heading for, whether Claude Code is still signed
  in (and how to renew it), and when Marshal last checked.

What the numbers mean for your bill is in [Models and costs](models-and-costs.md).

## Settings

Every switch Marshal has, in one place: General (your name, the plan and report times, pause everything), Agents
(turn each one on or off, its model, times and days, and your own instructions for it), Privacy and data (what
agents may read, how long life data is kept, where money comes from), Connections, Notifications, Calendar and
reminders, Models and limits, Projects, Sharing, Display and the Activity log (every model call and calendar write,
with what was read and what it cost, without the text).

The Planner, Mail and Career agents, and Quick jobs under Models and limits, can run on another company's model:
pick Gemini, Grok, OpenAI or OpenRouter in the model picker, then a model from the list your key can use. Models and
limits shows which keys are in your Keychain and copies the Terminal command to add one. See
[Other providers](models-and-costs.md#other-providers).
