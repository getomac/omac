# Audit a project for omac's worktrees

Only on the user's yes. omac runs parallel git worktrees of the project, each with its own dev processes, ports, compose services and coding agent. omac adapts to the project: it never asks the project to change its code. Read the code and change nothing while you audit: no file, no command that writes.

## What to read

1. `omac env detect` (`--json` for the notes): the `.omac.yml` omac proposes from the project as it is, with what it guessed (`inferred`), could not tell (`unknowns`), the brakes it saw (`blockers`) and the variables missing from the `.env` files. `omac project show LABEL` gives the settings kept for the project.
2. `omac check` from the main checkout: what runs, on which ports, what is KO.
3. The code, for what the detection cannot see.

## How omac runs a worktree

- Each process runs from the worktree on a port omac assigns: through `port.env` (a variable, PORT by default) and `port.arg` (added to its command, with the port template replaced). A tool that slides to the next free port instead of failing needs an argument that pins it (Vite: `--strictPort`).
- A compose service is `shared` (the worktree uses the main checkout's), `data-copy` (a database server: the worktree gets its own database `<name>_<slug>` on it, `database.env` naming the variables of the copied .env files that carry the name) or `per-worktree` (started again for the worktree, joined to the main stack's network, its published ports on 127.0.0.1).
- The untracked files of `copy` (`.env*` by default) are copied from the main checkout; omac rewrites the main ports and database names in the copies only.
- Templates, in braces, in `env`, `arg` and commands: port (the process's own), port:NAME, url:NAME, db:SERVICE, env:VAR (a value of the main checkout's .env) and slug (the worktree's), as in `--port {port:web}`. Commands use no `$`, backquote, `;`, `|`, `<`, `>` and chain only with `&&`.

## What to look for

A real brake on parallel worktrees that no field of `.omac.yml` nor setting can lift: an absolute path to the main checkout, a port hardcoded where no variable or argument changes it, a fixed `container_name` in the compose, a shared service that calls a per-worktree service by its name.

## What to give the user

In the chat: the project is ready, or the brakes found, each with its file and the smallest change; and the settings you would change (`PROJECT_DEV`, `PROJECT_TEST`, `PROJECT_WORKTREE_SETUP`…), each with why. Then wait: only on their agreement write the issue (title "Make LABEL run in parallel worktrees", ## Context, ## Changes, ## Acceptance criteria with one "- [ ]" per point) or set the settings (`omac project set LABEL KEY VALUE`). Never write a `.omac` or a `.omac.yml` in the repository, nor a branch, a PR or a `git config` for the audit.
