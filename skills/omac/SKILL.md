---
name: omac
description: "omac's procedures by topic, for an agent working on an omac task (an issue, a change, a review). When you need a decision, a password, a token or a key from the user, or want to tell them something, read ask.md. When a page asks for a code only the user receives or a captcha, read browser.md. Before you stop, when a delivery is refused, or when you are asked to commit, push or open a PR, read deliver.md. Before running tests, a build, the front, a browser or an HTTP check, or when something looks down or unreachable, read environment.md, then tests.md for tests. When your work changes something the user sees (a page, an interface, an email), read ui.md. When you write a temporary file or touch a file another task changes, read files.md. When your branch conflicts with its base, read conflict.md. When your task starts with an acceptance contract, read contract.md. When you learned something every agent of the project should know, read lesson.md."
---

# omac

omac runs coding agents on GitHub issues, each in its own git worktree and session. When you stop, omac delivers what you left: it commits, runs its checks, pushes the branch and opens or updates the PR. A refusal comes back to you with its reason. Read only the page of the topic at hand, next to this file.

| Topic | Page |
| --- | --- |
| Asking the user: a decision, a secret, a message | ask.md |
| A page that needs the user: a code, a captcha | browser.md |
| Stopping, delivery, commit message, a refusal | deliver.md |
| The worktree's environment: check, front, back | environment.md |
| Running tests and builds | tests.md |
| Something the user sees: design, screenshots | ui.md |
| Temporary files, files other tasks change | files.md |
| A conflict with the base branch | conflict.md |
| The acceptance contract | contract.md |
| Proposing a lesson | lesson.md |

Other commands: `omac state tasks|backlog|queue`, `omac transcript <worktree path>`, `omac anomalies`, `omac help`. `omac report --help` is the only reference for the flags.
