# A worktree in conflict with the base branch

A worktree does not get the base branch's new commits (a hotfix, a merged PR) by itself: it gets them only when it merges the base, which a PR conflict calls for.

Ask the task's agent, with `feedback`, for:

```sh
git fetch origin
git merge origin/<base>
```

Never a rebase: the Supervisor refuses the force-push a rebase needs. The agent resolves the conflict and pushes the merge commit (or omac does when it stops).
