# The worktree's environment

Source: packages/code/lib/check.sh (cmd_check), packages/code/lib/github.sh (issue_worktree_context), prompts/environment.md

Each worktree has its own front (the `dev` window of its tmux session, own port), its own dependencies and, when `.omac.yml` gives them, its own services. The back is the main checkout's compose stack, shared.

To show the user anything, use the front omac runs and give the address `omac check` lists under "Test on": omac publishes it itself. No front declared: say so; `omac env detect` proposes an `.omac.yml`.

Before tests, a build, the front, a browser or HTTP check, and before calling a page or an API broken:

1. Run `omac check --wait 180`: it waits for the dependencies, front and back, and gives the URLs to test. Test only on those.
2. A line stays KO: `omac check --fix --wait 180` restarts what is missing.
3. Still KO: keep working on the code, report the tests that need it as skipped, and show the user `omac check`'s output with the end of the log it names. A failed environment is a warning, never a reason to stop.

Never start another environment, run `docker compose`, change `.env` files or the front's port, or reinstall `node_modules` by hand. Restart the front with `omac check --fix`, never a bare `pnpm run dev`.

Exception: a project with its own `verify` skill (`.claude/skills/verify/SKILL.md`) has a trial environment of its own: follow that skill to open it, try your change there and stop it.

To look at a page or take screenshots: ui.md (never a Chrome of your own).

If your brief says the site does not run on this machine, omac tried it: do not look for the cause again, report the page as not seen.

An error gone once `omac check` is green came from the environment, not the code: it is not a bug.
