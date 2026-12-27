-- Task workers (#1155, docs/WORKERS.md): a machine of the tailnet that runs tasks for the Core. Written by core/workers.ts only.
-- workers: the last heartbeat of each paired worker and its inventory (accounts by label, versions, load), as JSON.
-- task_leases: the right of one worker to run a task, kept all the task's life. state: waiting (the worker never took it),
-- live, silent, lost. epoch grows when the user moves the task; an order or a result of an older epoch is refused.
-- worker_orders: the closed list of orders sent to a worker, by their action id: one replayed gives back the kept result.
CREATE TABLE workers (
  name TEXT PRIMARY KEY,
  seen_at REAL NOT NULL,
  inventory TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE task_leases (
  task TEXT PRIMARY KEY,
  worker TEXT NOT NULL,
  epoch INTEGER NOT NULL DEFAULT 1,
  renewed_at REAL NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting',
  path TEXT NOT NULL DEFAULT '',
  session TEXT NOT NULL DEFAULT ''
);
CREATE INDEX task_leases_worker ON task_leases(worker);
CREATE TABLE worker_orders (
  id TEXT PRIMARY KEY,
  worker TEXT NOT NULL,
  task TEXT NOT NULL,
  name TEXT NOT NULL,
  args TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  code INTEGER,
  out TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL,
  done_at REAL
);
CREATE INDEX worker_orders_worker ON worker_orders(worker, state);
