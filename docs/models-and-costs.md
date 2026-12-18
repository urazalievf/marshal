# Models and costs

Marshal runs Claude Code with your own sign-in. Every agent run counts toward your own Claude plan's usage limits, or
is billed to your API account if you switch a model to an API key. A few agents can also use a model from another
company (see [Other providers](#other-providers)). Marshal itself is free and stores no key.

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

**Add a key.** Get one from the provider ([Gemini](https://aistudio.google.com/apikey), [xAI](https://console.x.ai),
[OpenAI](https://platform.openai.com/api-keys), [OpenRouter](https://openrouter.ai/keys)) and put it in the macOS
Keychain yourself, in Terminal. There is no key on the line: macOS asks for it and hides what you type.

```
security add-generic-password -U -a marshal -s marshal-gemini-api -w
```

The others are `marshal-xai-api`, `marshal-openai-api` and `marshal-openrouter-api`. Settings > Models and limits
shows which ones are connected, lists the models each key can use, and has the line ready to copy. Then pick the
model for an agent in Settings > Agents, or for quick jobs in Settings > Models and limits.

**What to know.**

- The text that agent reads goes to that company instead of Anthropic. For Mail, that is your new mail: the sender,
  subject and, with Mail text on, the message itself. Sign-in codes and password resets are still dropped first, and
  the model still gets no tools, so a message cannot make it do anything.
- If the provider does not answer, or answers in the wrong shape, the agent's own Claude model does that job once,
  and the Activity log shows both. A planner on another model falls back to Opus.
- Marshal reads the key from the Keychain only to call that provider. It is sent in the request's header and never
  written to a file, a log or the console.
- Cost shows only where the provider reports it (OpenRouter does). The Budget page shows each provider's tokens per day.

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
