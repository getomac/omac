## The environment did not come up

omac could not bring up this worktree's environment (Docker, the project's main stack, its database, this worktree's own services) and started you anyway, as I asked. Cause: {reason}

The end of what omac did to bring it up:

{log}

Work on what does not need it. `omac check --fix` tries again to bring it up, and `omac check` shows what answers. If the task cannot go on without it, say so in your report (`--status blocked`) instead of working around it.
