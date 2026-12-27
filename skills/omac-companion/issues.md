# Splitting a feature into issues

For a complex feature or a large refactor the user wants split.

1. Read the code the feature touches, so each issue names the files and the approach it relies on.
2. One issue per deliverable, each with checkable acceptance criteria (a command, a test, a behavior to see), its files, and what it depends on.
3. Create them with `gh issue create`; refine an existing one with `issue_edit` (`gh issue view` to read it).
4. Give the user the list, in order, with the work mode you recommend for each (see `task-mode.md`).
5. Only when the user asks, run them with `loop_start`: its description says how to pick the profile and when to merge.
6. Propose a batch (`batch_start`) rather than the loop when the issues touch the same files or follow on from one another: they run one by one in a single worktree, a commit each and one PR, so no conflict and no merge to wait for between them. Give the order, and `after` (`N:M`) only for a real dependency. Start it only on the user's yes.
