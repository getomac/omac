-- Computer use in the background on a Mac worker (#1890, docs/WORKERS.md § 10): one row per worker the user set it up on.
-- enabled: 0 until the user turns it on (off by default); apps: the applications the user allowed, a JSON list of
-- {bundleId, name}, empty at first, the driver's bounded manifest; stopped_at / stopped_by: Stop pressed (in the cockpit or
-- on the Mac), nothing runs there until Resume clears them; applied_at: when the driver's daemon was last (re)started on
-- the manifest, which lasts 24 h at most, so the Core starts it again before. Written by packages/workers/core/computerUse.ts alone.
CREATE TABLE computer_use (
  worker TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  apps TEXT NOT NULL DEFAULT '[]',
  stopped_at REAL,
  stopped_by TEXT NOT NULL DEFAULT '',
  updated_at REAL NOT NULL DEFAULT 0,
  applied_at REAL NOT NULL DEFAULT 0
);
