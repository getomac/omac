# Temporary files and shared files

Source: packages/agents/lib/sess.sh (TMPDIR, agent_tmp_strays), prompts/temp-files.md, prompts/same-files.md

## Temporary files

Test scripts, command outputs, captures, patches and `mktemp -d` folders go in `$TMPDIR`, this task's own folder outside the worktree (never committed), kept when the task resumes and removed when it is cleaned up. Never write them to `/tmp` by its name.

## A file another task changes

Your brief lists the files other tasks of the project already change. Avoid changing them too unless the issue needs it; if you must, keep that change small and tell the companion with the omac tool `note_orchestrator` (a fact, one line).
