-- The threads of a companion's chat stay in place (#2073).
-- agent_proposals.thread, watches.thread: the thread whose companion made the card or set the watch (companion_threads.id),
-- which its result or its wake goes back to; '' the main conversation, NULL not known (a row from before, the triage, omac).
ALTER TABLE agent_proposals ADD COLUMN thread TEXT;
ALTER TABLE watches ADD COLUMN thread TEXT;
-- The id of the message that opened a thread, '' until read: what the chat knows the thread by, kept once a long
-- conversation is read without its first messages. Written by packages/code/core/companionThreads.ts alone.
ALTER TABLE companion_threads ADD COLUMN head TEXT NOT NULL DEFAULT '';
-- The thread each task was launched in, one row per task. path: the companion; task: ROOT#issue (taskKey,
-- packages/code/core/pilotRule.ts), task_path its folder, '' until known; thread: '' for the main conversation; at: when. A
-- task you gave a thread (task_pilots) is that thread's over this. Written by packages/code/core/taskPilots.ts alone.
CREATE TABLE task_launches (
  path TEXT NOT NULL,
  task TEXT NOT NULL,
  task_path TEXT NOT NULL DEFAULT '',
  thread TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL,
  PRIMARY KEY (path, task)
);
-- The order you gave the threads of the companion at path. thread: a thread's id, or the id of the message that opened one
-- of the main conversation; place: its rank, 0 the first. A thread without a row is above them, the last born first.
-- Written by packages/code/core/threadPlaces.ts alone.
CREATE TABLE thread_places (
  path TEXT NOT NULL,
  thread TEXT NOT NULL,
  place INTEGER NOT NULL,
  PRIMARY KEY (path, thread)
);
