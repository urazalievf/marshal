# Models and costs

Marshal runs Claude Code with your own sign-in. Every agent run counts toward your own Claude plan's usage limits, or
is billed to your API account if you switch a model to an API key. A few agents can also use a model from another
company, with an API key or on a subscription you already have (see [Other providers](#other-providers)). Marshal
itself is free and stores no key or sign-in.

## Which model does what

Each kind of work has a model, set in Settings > Models and limits.

| Work | Default | Why |
|---|---|---|
| Building, questions, fixing review findings | Opus | the work that changes code |
| Reviews, design, planning, checking a pull request | Fable, then Opus at the cap | judgment work; reviews and checks move to Sonnet at the cap |
| Sorting your notes inbox | Haiku, or your local model | small and frequent |
| The chief | Opus | the one you talk to |
| Life agents | see [Life agents](life.md) | Haiku for mail and balances, Sonnet for the coach, Opus for the weekly money and career looks |

**Caps** keep a busy week from using up your plan. Once Fable has done 10 project runs in 7 days, reviews and pull
request checks use Sonnet and design and plans use Opus. Once Opus has done 25 project runs in 7 days, automatic
work stops until the week rolls on. Both numbers are in Settings > Models and limits, beside "Agents at once" (4)
and the automatic runs a day (3 per project, 8 in all).

## How each model signs in

By default every model uses your Claude subscription, the same sign-in as Claude Code. To bill one model to an API
key instead, put the key in the macOS Keychain and switch that model:

```
security add-generic-password -s marshal-anthropic-api -a marshal -w
marshal auth haiku api
```

`marshal auth haiku subscription` switches it back. A common split is Haiku on the API (cheap, frequent, and off your
plan's limits) and everything else on the subscription.

## A local model

With [Ollama](https://ollama.com) on your Mac, sorting your notes inbox (see
[Getting started](getting-started.md#6-drop-work-in-from-anywhere)) can run locally for free:

```
ollama pull qwen3:8b
marshal local on qwen3:8b
```

`marshal local off` goes back to Haiku. Everything else, mail included, stays on the models above.

## Other providers

Google Gemini, xAI Grok, OpenAI and OpenRouter (which reaches many other models, such as DeepSeek, Mistral and Llama)
can do the work of the agents that use no tools:

- the Planner, which lines up the day and asks the morning questions,
- Mail, which sorts new mail,
- Career, the weekly career look,
- quick jobs: sorting your notes inbox and short status lines.

Everything else stays on Claude. The coach, Money and Balances read your Google Sheet and Copilot Money through
Claude's connectors, which only Claude can use. Project runs, reviews and the chief are Claude Code sessions.

There are two ways in to each company, and you can use either or both:

| Company | API key (billed per call) | Subscription (your plan, through the company's own tool) |
|---|---|---|
| Google | Gemini key | Google AI (Pro, Ultra or the free tier) through Gemini CLI |
| OpenAI | OpenAI key | ChatGPT (Plus, Pro, Business and the rest) through Codex |
| xAI | Grok key | SuperGrok through Grok Build: not offered yet, see below |
| OpenRouter | OpenRouter key | none |

**Add a key.** Get one from the provider ([Gemini](https://aistudio.google.com/apikey), [xAI](https://console.x.ai),
[OpenAI](https://platform.openai.com/api-keys), [OpenRouter](https://openrouter.ai/keys)) and put it in the macOS
Keychain yourself, in Terminal. There is no key on the line: macOS asks for it and hides what you type.

```
security add-generic-password -U -a marshal -s marshal-gemini-api -w
```

The others are `marshal-xai-api`, `marshal-openai-api` and `marshal-openrouter-api`. Settings > Models and limits
shows which ones are connected, lists the models each key can use, and has the line ready to copy. Then pick the
model for an agent in Settings > Agents, or for quick jobs in Settings > Models and limits. `marshal doctor` and
Settings > Connections check each key too: whether the provider takes it, and whether a job is set to a provider that
has no key yet.

**What to know.**

- The text that agent reads goes to that company instead of Anthropic. For Mail, that is your new mail: the sender,
  subject and, with Mail text on, the message itself. Sign-in codes and password resets are still dropped first, and
  the model still gets no tools, so a message cannot make it do anything.
- If the provider does not answer, or answers in the wrong shape, the agent's own Claude model does that job once,
  and the Activity log shows both. A planner on another model falls back to Opus.
- Marshal reads the key from the Keychain only to call that provider. It is sent in the request's header and never
  written to a file, a log or the console.
- Cost shows only where the provider reports it (OpenRouter does). The Budget page shows each provider's tokens per day.

### Use a subscription instead of a key

If you pay for ChatGPT or Google AI, Marshal can use that plan through the company's own command-line tool. You
install the tool and sign in to it yourself, in Terminal, once:

```
npm i -g @google/gemini-cli     # then run gemini and pick Sign in with Google
npm i -g @openai/codex          # then run codex login and sign in with ChatGPT
```

Settings > Models and limits shows each company's key and sign-in side by side, says which is set up, and has the next
command ready to copy. In the model picker, each company lists its API key and its subscription, for example "ChatGPT
sign-in". `marshal doctor` and Settings > Connections show the same: signed in, installed but not signed in, or not
installed with the commands that fix it.

Which jobs each one does, and why:

- **Google AI (Gemini CLI): the Planner, Mail, Career and quick jobs.** Marshal runs it with a policy that turns off
  every tool, so the model is offered none; with no extensions and no MCP servers; and with Marshal's own instructions
  in place of the tool's coding prompt.
- **ChatGPT (Codex): Career and quick jobs only.** Marshal runs it read-only, in an empty folder, with no shell, no web
  search, no subagents and no MCP servers, but Codex always keeps one file-editing tool (which the read-only setting
  refuses). Since it is not entirely tool-free, it never gets text other people wrote: not Mail, and not the Planner,
  which reads calendar invites, issues and items from mail.
- **SuperGrok (Grok Build): not offered yet.** Grok Build has no documented way to answer one prompt with its tools
  off, so Marshal does not run it. Connections shows whether it is installed and signed in. An xAI API key works for
  every job.

**What to know.**

- Marshal never opens, copies or sends the sign-in these tools keep, and never calls the company with it. It runs the
  unchanged tool with the prompt on its input, reads the answer, and checks whether you are signed in with the tool's
  own status command, or only whether its sign-in file is there.
- A subscription has its own limits, separate from your Claude plan: a number of requests a day for Google AI, and
  limits per 5 hours and per week for ChatGPT, shared with the rest of your Codex use. When a limit runs out, the tool
  is not installed or you are signed out, the agent's own Claude model does that job once, and the Activity log says why.
- Subscription calls show on the Budget page with their tokens and no cost: your plan covers them.
- Each one runs under its company's terms for that plan, and the text the agent reads goes to that company.
- People you share Marshal with use your sign-ins and your plan's limits too. If they start work that uses these
  agents, keep those agents on Claude or a key.
- The tools keep their own history on your Mac, in `~/.gemini` and `~/.codex`, as they do when you use them yourself.

## Seeing what you use

The Budget page shows agent runs per day for 30 days by model, output tokens per day for 7 days by model, runs
per model against the caps this week, and, once you use one, tokens per day for each other provider. Settings > Activity log lists every model call with what it read and what it
cost, without the text.

## GitHub Actions minutes

- **Free:** watching CI after a merge (it reads GitHub, which uses no minutes), and running CI on your Mac (Run it
  here, `marshal ci`).
- **Costs minutes:** Run again on GitHub, which only you can choose. Public repositories do not use minutes at all.
- **Guard:** the Budget page projects where the month's minutes are heading. Past 1,500 of GitHub's 2,000 free
  minutes, autopilot pauses and an alert comes to Today.

## Keeping usage down

- Park projects you are not working on this week (Projects page, Active off).
- Lower the caps, or "Agents at once", in Settings > Models and limits.
- Turn off life agents you do not need in Settings > Agents, or move their times.
- Ask for fewer morning questions (Settings > General > Questions a day).
- Leave autopilot off where you would rather pick the next issue yourself.
- Settings > General > Pause everything stops every agent and model call at once.
