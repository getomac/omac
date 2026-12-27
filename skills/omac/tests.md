# Tests and builds

Source: prompts/tests.md, packages/code/lib/proof.sh (board_proof_summary)

Read environment.md first: `omac check --wait 180` must be green before tests, a build or the front.

- Test only what you change: write the test of your change (or add a case to the test that already covers that code), watch it fail without your fix, then pass with it. The project's `AGENTS.md` says where tests go and how to run one.
- Run that one test file or fixture alone. Never the whole suite, a whole test folder, a "changed files" run (`tests/run.sh --changed`), a full build or a browser run: the whole suite runs at night, and a red night opens a task that repairs it.
- Exception: a project with its own `verify` skill (`.claude/skills/verify/SKILL.md`): follow it to try your change before you deliver, its build and its browser included.
- Do not run a passing test again while the code it covers is unchanged, and take no performance or before/after measurements unless the issue asks for them. Exception: for a bug that is hard to reproduce or a risky change (a migration, data deleted), verify as much as it takes.
- Do not report your test runs: omac reads them from your transcript (the command, whether it passed, whether code changed since), and finds the pages to check from the files you changed.
- A test that fails only until `omac check` is green failed on the environment, not the code.
