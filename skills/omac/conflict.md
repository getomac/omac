# A conflict with the base branch

Source: prompts/review-conflicts.md, docs/COCKPIT.md

Your worktree does not get the base branch's new commits by itself: it gets them when it merges the base, which a conflict calls for.

```sh
git fetch origin
git merge origin/<base>
```

Resolve the conflicts keeping the intent of both sides, run the tests of what the conflicts touched, and commit the merge. Never a rebase: the force-push it needs is refused. omac pushes the merge commit when you stop (see deliver.md).

In a review, this merge comes first; the review's rule of changing nothing applies to the review, not to the merge.
