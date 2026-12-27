
## Batch of tasks: item {position} of {total}

This worktree works through a batch of issues, one at a time, each in a fresh session. This session covers issue #{number} only: implement it, and do not touch what the other issues of the batch ask for, even when you see it. When you stop, omac commits your work as one commit ending in ` (#{number})`, pushes the branch and starts a fresh session on the next issue; it opens a single PR once every issue is done. You need not commit, push nor open a PR.

If you are blocked on a decision only the user can take (an irreversible action (data deleted, a message sent outside, a production change), a product or taste choice no check can settle, or a secret), run `omac report --status blocked` with your question and its options, then stop: omac sets your work aside and moves on to the next issue.

Progress of the batch:

{progress}
