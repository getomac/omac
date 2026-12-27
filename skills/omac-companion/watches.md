# Watches and reminders

Your notebook keeps no wait: what you promise to follow, omac keeps with the MCP tool `watch`. It fires once, then stays
listed a week. `watch` with no argument lists them; `remove` takes an id.

Two actions, for every kind below:

- `alert`: omac tells the user itself on `channels` (`cockpit`, `phone`, `slack`; default cockpit and phone), without you.
- `wake`: omac wakes you with your `instruction` alone, so write it to stand on its own: it survives a `/clear`.

## On an event

`target_kind` (`task` by its path, `pr`, `issue` by their number), `target`, `event`: `plan`, `question`,
`pr`, `ready`, `conflict`, `done`, `blocked`, `failed`. The end of each task of your project wakes you without a watch
(#1852): watch a task's `done` or `ready` only for something else than its card (another project's task, an alert to
the user). Such a watch waits for the turn that follows the delivery of the feedback you sent the task.

## At a date

A reminder fires at the first pass past its date; one missed while omac was off goes at the next pass, once.

- `at`: an ISO date (`2026-12-16`, 9:00 local time) or date-time (`2026-12-16T14:30`).
- `in`: a duration from now: `30m`, `3h`, `2d`, `1w`.
- No `event`. `target_kind` and `target` are optional: they only say what it is about. What to remind goes in
  `instruction` (a `wake`, required) or `label` (an `alert` without instruction).

Every reminder that fires is a card in the user's To do (Done, Later, Dismiss), whatever its action: never propose a
second card for it. A `wake` also wakes you, its line naming the card: once you did what it says, close it with
`proposal_report` (`id` the card, `done` with what you did), or report `done=false` with why and it stays for the user.
Write the label or instruction without « Reminder: »: the card says it.

```
watch at="2026-12-16" action=wake instruction="Measure the companions' cost, then propose Fable or not"
watch in="2d" target_kind=issue target=12 label="Look at #12's plan again"
```

In a project without a repo, what the user themselves has to do that day is a line of their checklist (`checklist`, action
`add`, with `due`), which omac reminds: set no reminder besides.

## Some time after an event

`after` with an event watch: when the event comes, omac tells nobody and sets the reminder that long after it.

```
watch target_kind=pr target=1738 event=done after="7d" action=wake instruction="Measure, then decide on Fable"
```

The user sets theirs from the cockpit (« Me prévenir » / « Me le rappeler… »); they show in your list as set by the user.
