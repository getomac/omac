-- The threads of a companion's main conversation you closed by hand, one row per thread: they have no row in
-- companion_threads, whose ended_at says the same of the others. path: the companion; thread: the id of the message that
-- opened it; ended_at: when, epoch seconds. Written by packages/code/core/threadPlaces.ts alone.
CREATE TABLE main_threads_closed (
  path TEXT NOT NULL,
  thread TEXT NOT NULL,
  ended_at REAL NOT NULL,
  PRIMARY KEY (path, thread)
);
