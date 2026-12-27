-- Computer use on the Mac omac itself runs on (#2038, docs/WORKERS.md § 10): what its driver last said (facts, the JSON a
-- Mac worker sends in its inventory, plus held: who else has the driver's service) and when it was read (read_at). One row
-- at most: this Mac is no worker, so it has none in workers. Written by packages/workers/core/computerUse.ts alone.
CREATE TABLE computer_use_here (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  facts TEXT NOT NULL,
  read_at REAL NOT NULL
);
