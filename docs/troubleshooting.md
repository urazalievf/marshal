# Troubleshooting

Start with:

```
marshal doctor
```

It checks every connection without a model call and gives the one step that fixes each problem. The same list is in
Settings > Connections. The background jobs write to `logs/tick.log` and `logs/console.log` in
`~/Library/Application Support/marshal`.

## The console does not open

- Run `marshal install` again. It reloads both background jobs (the 5-minute check and the console) and relinks the
  `marshal` command; it is safe to repeat.
- To see the error itself, run `marshal serve` in Terminal and open http://localhost:4100.
- `marshal: command not found`: add `~/.local/bin` to your PATH, or run `node bin/marshal.mjs` from the repository.

## The chief is offline or does not answer

- `marshal chief` says whether it is up, whether it waits on you, and its last messages. `marshal up` starts it.
- It may be waiting for an Allow or Deny card: look on the Chief page, or `tmux attach -t marshal`.
- If Claude Code's sign-in expired, the Budget page says so. Run `claude` in Terminal, then `/login`.
- After an update or a changed privacy switch the chief restarts by itself once it has been quiet for half an hour.

## Nothing starts

Check, in this order:

1. Settings > General > Pause everything is off.
2. The project is active (Projects page) and has a `repo`.
3. The caps: the Budget page shows runs per model against the weekly caps, and automatic runs a day are limited to 3
   per project and 8 in all (Settings > Models and limits).
4. "Agents at once": at most 4 run together, and the plan's tasks start one per project at a time; the rest wait
   their turn.
5. CI minutes: past 1,500 projected this month, autopilot pauses and Today has an alert.
6. Autopilot says "waiting on you, nothing to build": its last batch found nothing, so it waits until you open or
   comment on an issue there, or answer what its agents asked.

## The morning plan or a coach message came late

A sleeping Mac runs nothing. Settings > General > Keep this Mac awake while plugged in keeps it awake (the screen still
turns off, and closing the lid still sleeps it). "Plan again" on the Plan and PRs page plans now.

## Calendar, Reminders or Mail say no access

macOS asks once per app. If you said no, use Settings > Privacy and data > Ask for access, or allow Marshal Helper in
System Settings > Privacy & Security. If the helper was never built (Xcode's command line tools were missing),
install them with `xcode-select --install` and run `marshal install` again.

## A pull request says "red on GitHub"

Its checks failed or were stopped on GitHub, or GitHub never ran them and they passed only on your Mac. It will not
merge by itself and Merge all skips it. Open it on GitHub to see why; if the failure is not the code's (a missing
runner, a flaky step), **Merge anyway** on Today (two clicks) or `marshal merge <n> --anyway` merges it.

## "CI never ran: GitHub gave it no runner"

Not a code failure: GitHub had no machine for the job, which happens when the account is out of minutes or at its
spending limit, or the job asks for a runner that is not available. Marshal runs the same checks on your Mac by itself and settles it when they
pass. **Run again on GitHub** is there if you want GitHub's own result; it uses minutes on a private repository.

## Old worktrees pile up

`marshal cleanup` lists finished worktrees; `marshal cleanup --yes` or Move to Trash on Today removes them. Anything
with changes, new files or unpushed commits is never touched.

## Updating

Marshal updates itself: once an hour, if your copy is on `main` with no changes of its own, it fast-forwards to the
newest version and restarts the console. Turn this off in Settings > General > Update Marshal after you merge its PRs.
To update by hand:

```
cd ~/marshal
git pull --ff-only
marshal install
```

## Uninstalling

```
marshal uninstall
```

That removes the background jobs and the `marshal` command. Then move to the Trash, if you want them gone too:
`~/Library/Application Support/marshal` (all of Marshal's data, including the helper app), the repository folder,
and `Projects/Marshal` in your notes folder.
