-- The commands an agent really ran (#1110): one row per Bash command of a task, written by core/commands.ts only, secrets already
-- masked by the bash. path is the task's worktree; exit_code is NULL when the agent was interrupted; output is bounded
-- (OMAC_COMMAND_OUTPUT_MAX), its start and its end.
CREATE TABLE task_commands (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL,
  at REAL NOT NULL,
  command TEXT NOT NULL,
  exit_code INTEGER,
  failed INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  output TEXT NOT NULL DEFAULT '',
  cut_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX task_commands_path ON task_commands (path, id);
