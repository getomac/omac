-- The thread the user gave a task to (#2040), over the one deduced from what each thread launched: one row per gesture, the
-- last one not undone (undone_at) being the choice. path: the companion; task: ROOT#issue, or a free session's path (taskKey,
-- packages/code/core/pilotRule.ts), task_path its folder then; thread: its pilot, '' taken out of every thread; born: 1 when
-- that thread was opened for it; from_thread: the one it left; notice, quiet: the messages held for the two (held_messages), '' for none. Written by
-- packages/code/core/taskPilots.ts alone.
CREATE TABLE task_pilots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  task TEXT NOT NULL,
  task_path TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  thread TEXT NOT NULL DEFAULT '',
  born INTEGER NOT NULL DEFAULT 0,
  from_thread TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL,
  notice TEXT NOT NULL DEFAULT '',
  quiet TEXT NOT NULL DEFAULT '',
  undone_at REAL
);
CREATE INDEX task_pilots_of ON task_pilots (path, task, id);
