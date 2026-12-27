---
name: verify
description: "Try your change to omac in a real trial cockpit, then try to break it, before you deliver. Use when a change touches what omac does: the cockpit's interface, the Core, the bash, an agent's conversation. Not for a change to docs or tests alone."
---

# Try it in a real cockpit, then try to break it

A passing test and a component demo do not show that the change works from end to end. Open the trial cockpit, do what the user will do, try to break it, and say what you saw. This is an instruction, not a gate: nothing blocks a delivery. It adds no test suite.

Size the effort to the change: the journey it touches and the few cases that make sense for it, never the whole list below. A label takes two minutes; a new flow deserves more.

Run it where the task's agent works, never on a server that only serves the cockpit: the front's build and one more browser can freeze it.

## Open it, and always stop it

```sh
tests/serve/trial.sh start --lang fr   # builds the front if it changed, prints the address with its token
tests/serve/trial.sh down              # the server gone, the page still open; `up` brings it back on the same address
tests/serve/trial.sh run omac/bin/omac state tasks   # any command inside it; $STATE is its state folder
tests/serve/trial.sh stop              # always, also after a failure: every process and file of the trial goes
```

It is this checkout's real `omac serve` (front, Core, bash, tmux, conversation) on fixture projects and tasks, in its own HOME, state, tmux and port, with a stand-in `claude`: no GitHub, Google, Asana or Claude, and never the omac in service. After you edit the code, `stop` then `start`.

`start --acme` fills it with the fictional company of the README's captures instead: three projects, eight tasks at different stages, a question, a plan, a merge card, a companion's threads and an agent's live browser. No agent runs there.

`start --blank` is a fresh install, with no project: it opens on the first steps, Claude signed in, its assistant the stand-in.

If the front does not build or the cockpit does not start, give the error as it is in your delivery. Do not work around it.

The agent of task #191 runs and answers what you write. A message that holds one of these words plays another case: `trial:question` (choices), `trial:plan` (a plan to approve), `trial:slow` (a long answer), `trial:error` (a turn that fails).

## Walk through it

1. With the `mcp__omac-browser__…` tools, open the address, then do the journey your change touches as the user would: click, type, send. Look at each step (`browser_snapshot`, `browser_take_screenshot`) and at the page's errors (`browser_console_messages`).
2. Do it wide (1440 × 900), then phone-sized (`browser_resize`, 390 × 844).
3. Screenshots for the report: `browser_take_screenshot`, in both sizes. `omac shot` cannot take the live cockpit (it waits for the end of an event stream that never ends): keep it for the component demos.

A hidden copy of an element can sit in the page: aim with `:visible` (the message box is `#draft:visible`).

No usable browser on this machine (no Chrome, or the tools fail): never start a Chrome yourself. Do the same actions on the cockpit's API with `curl` and the token of the address, take the demos with `omac shot` if it works, and say that the journey was not interactive and why.

## Try to break it

Pick what makes sense for your change:

| Case | How |
| --- | --- |
| Huge or odd text | paste 20 000 characters, one word with no space, emoji, `<b>`, quotes, line breaks |
| The same action twice | `browser_click` with `doubleClick`, or send again before the answer |
| Reload in the middle | `browser_navigate` to the same page during `trial:slow` |
| Network cut, server restarted | `down` during the action, look at the page, `up`, look again |
| Server error | `browser_evaluate`: `() => { const real = window.fetch; window.fetch = (url, init) => String(url.url ?? url).includes('/api/act') ? Promise.resolve(new Response('{"error":"trial"}', { status: 500 })) : real(url, init); }`, act, then reload |
| Empty list | a project with no task, a search that finds nothing |

A defect your change causes: fix it and try again. One that was there before: report it, do not fix it here.

## Say it in your delivery

In the PR description or `omac report --summary`: what you opened, the journey, the cases tried and what each one showed, what you did not try. Attach the screenshots, wide and phone-sized (`--file`). Never write that something works when you did not see it.

## What it does not cover

The Mac and iPhone apps, real accounts and services, distant workers, and the scheduler's passes: they are off here, so the task list keeps its fixture stages (the loop, automatic merges and notifications do not run). Say so when your change depends on one of them.
