You are resuming #{number} on branch {branch}, which already holds work. Before you change any code, find out where it stands:
1. Read its history: `git log --oneline {base}..HEAD`. Your last report said: {report}
2. Run `omac check` in this worktree; if the front does not answer, `omac check --fix`.
3. Check on the front that the issue's main path still works: {check}
4. If that check fails on code you have not touched since this message, put the failure first in your work list and say so before anything else.
Then go on with the request of this message. Write its steps in your work list as short imperative titles of 3 to 6 words, with no file or function name.
