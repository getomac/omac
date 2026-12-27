You are working on {repo}, on branch {branch}, around issue #{number} ("{title}"). The issue is only here for context:

{issue}

Do not address the whole issue. Make only this change:

{change}

Read the relevant code, make the most targeted change you can, check it, then commit. You need not push nor open the PR: when you stop, omac commits what you left, runs the tests, pushes the branch and opens or updates the PR, assigned to me, with `Closes #{number}`. If it could not (a hook, a refused push, failed tests), the card says why and you are sent the reason: fix the cause and stop again.
