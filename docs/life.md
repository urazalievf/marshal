# Life agents

Beside your code, small agents read the rest of your day and bring back the few things that need you. All of them
are optional: turn each on or off, change its model, times, days and instructions in Settings > Agents.

The rule for all of them: **plain code collects, a model with no tools thinks, plain code acts.** A model never gets
to send, pay, trade or post, because no agent is given a tool that can.

| Agent | What it does | Model | When |
|---|---|---|---|
| Planner | lines up the day's project work and asks at most 3 questions only you can answer | Fable, Opus at the cap | 6:30 AM |
| Mail | finds bills, deadlines, appointments and people waiting on you; drafts replies, never sends | Haiku (Opus for a draft you ask for) | 7:15 AM, 12:30 PM, 5:30 PM, only when there is new mail |
| Coach | morning orders, a lunch check and the evening mirror | Sonnet | 7:00 AM, 11:30 AM, 9:00 PM |
| Balances | keeps the Money page current from Copilot Money, when it is one of your money sources; numbers only | Haiku | 7:30 AM, 5:30 PM |
| Money | a weekly look at spending, bills, card credits, fees and how holdings are spread; facts only | Opus | Sunday 7:45 AM |
| Career | next moves for your work, checked against your contracts and dates | Opus | Monday 7:45 AM |
| Deadlines | taxes, renewals, home upkeep and other dated items | none (plain code) | every check |

Their findings are on the Life page and in `marshal life`. The chief is the one voice for all of it, but it never
reads your mail or accounts itself.

## Mail

Mail is read through Marshal Helper, a small app `marshal install` builds and signs on your Mac; macOS asks you once to
allow it. It can read Mail and has no command to send.

Mail is written by strangers, so it is handled as untrusted:

- Sign-in codes, password resets and security alerts are dropped by code before any model sees them.
- The model that reads mail has no tools at all and must answer in a fixed shape; code decides what happens with the
  answer. Each sender's mail goes in its own call.
- An item from mail can become a reminder (at most 6 a day, titled "Mail: ...", without links or phone numbers) and
  nothing else.
- The chief and the planner see only an item's kind, the sender's domain, the amount and the date. The wording stays
  on the Life page, where you can also draft a reply to send yourself.
- Settings > Privacy and data can turn mail off, keep message text out, leave out archived mail or whole accounts,
  and list senders never to read.

## Calendar and reminders

Marshal reads your calendar and reminders through the same helper app. Your open reminders show on the Life page's
Reminders tab, by list, where ticking one marks it done in Reminders. It can also add reminders and time blocks
(`marshal remind`, `marshal event`, or Add on the Life page). Settings > Calendar and reminders picks whether it adds
them directly, only when you click Add, or never, and which calendar and list it writes to. Every write keeps how
things were, so each one has an undo (`marshal undo <id>`). Repeating events and events with other people are never
changed.

## The coach

The coach writes three times a day from your plan, calendar, reminders and log. Until it has had 7 clean days in a
row (every message ready within 15 minutes of its time) it stays in the console; after that it also messages you.
Coach messages wait during quiet hours.

The evening check is five yes-or-no questions plus mood, energy and sleep:

| Letter | Question |
|---|---|
| W | Woke on time |
| D | Deep block done |
| T | Top 3 done |
| M | Moved: training, sport or a walk |
| S | Screens off and lights out on time |

Log it with the Evening check button on the Life page, by answering the coach's evening message to the chief, or with
`marshal log --score 11010 --mood 4 --energy 3 --sleep 7`. The last 30 evenings are graphed on the Life page. If you
keep a Google Sheet for the coach (Settings > General > Coach sheet, with Plan, Feed and Log tabs), each finished day
is also added to its Log tab. The coach's own routine and what a low day still asks of you are `coachJobs` and
`coachFloor` in `config.json`.

## Money

The Money page works like a budgeting app on Marshal's own ledger, kept on your Mac: accounts and balances,
transactions you can recategorize, note and mark reviewed, budgets per category, recurring charges, cash flow and net
worth. The money agents get a short list of read-only tools; any other tool is refused. They report facts and never
trade or say what to buy or sell.

### Where your money comes from

Turn on as many sources as you like in Settings > Privacy and data > Money sources. The setup for each is in the
[README](../README.md#connections).

- **Copilot Money**, read by a small model twice a day through its Claude connector.
- **The Claude app**: Personal Finance reads your banks there. Say "Sync my money to Marshal" in a chat with it on, and
  it sends what is new since the last sync. If it has not synced in three days, Marshal reminds you once a day.
- **Files**, any time, on the Money page or with `marshal money import <file>`: exports from Monarch, YNAB, Mint or
  Credit Karma and Copilot Money, statements from Chase, Capital One and American Express, OFX or QFX files from any
  bank, and any spreadsheet with a date and an amount (or debit and credit columns). Marshal tells the format from
  the columns. Importing the same file again updates the rows it has and adds none twice.

**Duplicates.** The same account from two sources becomes one account when they agree on the institution and the last
4 digits, or, without digits, on the institution, the kind and the name. Its balance is the one synced most recently.
If Marshal links two accounts that differ, split them on the Money page; if it misses a match, merge them there.
Within one account, a purchase two sources both report (the same amount to the cent, or close for a pending one,
within three days, with a similar name) is one row that remembers both. Two real purchases from the same source, like
two coffees on one day, stay two. Your categories, notes and exclusions stay through every sync.

**Moving off Copilot Money.** Before it ends, export your transactions from Copilot as a CSV and import the file, so
your history comes along. Then turn on the Claude app source and sync once; the purchases both have are matched, not
doubled. When Copilot is gone, turn it off under Money sources.

Marshal keeps at most the last 4 digits of any account number, and treats merchant and account text as data, never
as instructions.

## Deadlines

Add dated and repeating items on the Life page under Deadlines: a one-off date (a car registration, a tax filing), or
a day of the month that repeats every month or only in the months you pick (quarterly taxes, a filter to change).
Each has a lead time, so it shows up on Today that many days before. No model is involved.

## What pings you

Questions on money, career, health and family, and the reports of the money and career agents, ping your phone as a
count only, unless you turn on Settings > Notifications > Private text in pings. Settings > Display can blur
mail, coach and career text in the console, for when someone is looking over your shoulder.
