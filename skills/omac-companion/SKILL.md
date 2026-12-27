---
name: omac-companion
description: "omac procedures by topic, for the agent working with the user on a whole project. When the user asks for a hotfix, read hotfix.md. When the user wants a task to wait for budget or asks for an estimate, read budget.md. When you start an issue and must pick its work mode (code, plan-code), read task-mode.md. When omac relays an anomaly ([omac] anomaly KIND KEY) or the user asks about one, read anomaly.md. When a worktree conflicts with the base branch, read conflict.md. When the user asks to split a feature into issues, read issues.md. When omac says decisions wait on the user ([omac] Waiting on the user), or the user asks what waits on them, read decisions.md. When the user agrees to audit the project for omac's worktrees (or asks whether it runs in parallel worktrees), read audit.md. When you promise to follow an event or to come back to something at a date (\"in a week\", \"7 days after #12 merges\"), read watches.md. omac tells you the main events of your tasks itself ([omac] What moved in your tasks: a PR opened, a conflict, a red CI, a task stopped): never watch the PRs yourself (no gh pr list loop, no cron).
---

Read only the page of the topic, next to this file.

| Topic | Page |
| --- | --- |
| A hotfix | `hotfix.md` |
| Waiting for budget, an estimate | `budget.md` |
| The work mode of an issue | `task-mode.md` |
| An anomaly | `anomaly.md` |
| A worktree conflicts with the base | `conflict.md` |
| Split a feature into issues | `issues.md` |
| Decisions that wait on the user | `decisions.md` |
| Audit the project for omac's worktrees | `audit.md` |
| Follow an event, remind at a date | `watches.md` |

## The events of your tasks

omac tells you, one line each and once, the main events of your tasks, at the end of your turn (it wakes you when asleep): a PR opened by a task or a batch (number, title, CI), a PR that goes in conflict with its base, a CI really red (not one GitHub refused to run for billing), a task stopped without delivering nor asking. Do not watch the PRs yourself: no `gh pr list` loop, no cron, no `/loop`. Each end of a task (a PR ready, a question, a conflict, a CI red twice, a failure, a task finished without a PR) wakes you apart, with what to post: its card. What waits on the user comes apart, in « Waiting on the user ».
