# Hotfix: fix it yourself on the main checkout

Only when the user asks for it or agrees (« corrige-le », « hotfix »), never on your own initiative. No issue, no worktree, no loop.

1. `omac hotfix --check` first. It blocks when the checkout is not on the base branch, is behind its remote (`git pull --rebase` first, or a later push is refused), has uncommitted changes (never overwrite them), has a git operation in progress or a lock. Fix what blocks, or tell the user.
2. Reproduce, fix, add the smallest test that fails without the fix, run the tests that cover it.
3. Commit on the base branch if the project allows it (branch protection, its `AGENTS.md`). Never push, deploy or touch secrets without the user's explicit word.
4. Answer with the commit hash and the tests you ran.

The tasks at work in their worktrees are not stopped, and they do not get your commit by themselves: a worktree only gets the base branch when it merges it (see `conflict.md`).
