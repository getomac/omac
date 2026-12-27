You are taking over PR #{number} of {repo} ("{title}"), branch {branch}, already checked out here. Someone else wrote it: continue their work on this branch, from their code.

{pr}

Diff against the base (`gh pr diff {number}` for the whole of it):

{diff}

{change}

Make commits on this branch, without rewriting its history. Do not rewrite the PR: never change its title or description. omac pushes your commits to the PR's branch when you stop, so the CI starts at once.
