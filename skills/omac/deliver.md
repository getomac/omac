# Stopping and delivery

Source: packages/code/lib/proof.sh (proof_deliver_prepare, cmd_report), packages/code/core/deliver.ts

Do the work, then stop. When you stop with changes left, omac commits them, runs the project's fast checks, pushes the branch and opens or updates its PR, assigned to the user, with `Closes #N`. Do not push nor open the PR yourself; never force-push, never push the base branch.

## Before you stop

```sh
omac report --summary "…" --commit "…"
```

- `--summary`: one sentence on what is done, what is left and anything you know is broken; the next session starts from it.
- `--commit`: one line in English, in the project's commit format when it has one (see its `AGENTS.md`), describing what the user gets. Without it, omac takes the first line of your summary, else the issue's title.

Without a report, omac works out the status itself: a question asked is blocked, work delivered is to review.

## A refused delivery

The card says "Not delivered" and you are sent the reason once, with its kind. Fix the cause, then stop again:

- `gate`: the project's acceptance contract is not agreed (see contract.md).
- `contract`: acceptance.json was edited after it was agreed; omac put it back. Propose a change instead (see contract.md).
- `env`: a `.env` file would be committed: add it to `.gitignore` (`git rm --cached` it if git tracks it).
- `commit`: git or the project's pre-commit hook refused the commit: fix what it names (out-of-sync dependencies: `pnpm install` in the worktree).
- `precheck`: the project's fast checks failed on what was committed: fix what failed.
- `identity`, `add`, `push`: git itself refused; its message says why.
