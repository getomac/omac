-- The machine's consumption history (#1033): one sample a minute with what was running, kept 90 days. The samples of
-- more than 7 days are summed up by hour and number of agents (health_hours: average, p95 and max of each measure),
-- so the tables stay bounded. A measure that could not be read is NULL.
CREATE TABLE health_samples (
  at INTEGER PRIMARY KEY,
  cpu_user REAL,
  cpu_system REAL,
  load1 REAL,
  load5 REAL,
  cores INTEGER,
  ram_used REAL,
  ram_total REAL,
  swap_used REAL,
  swap_total REAL,
  disk_used REAL,
  disk_total REAL,
  agents INTEGER,
  stacks INTEGER,
  builds INTEGER
);

CREATE TABLE health_hours (
  hour INTEGER NOT NULL,
  agents INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  cpu_avg REAL, cpu_p95 REAL, cpu_max REAL,
  load5_avg REAL, load5_p95 REAL, load5_max REAL,
  ram_avg REAL, ram_p95 REAL, ram_max REAL,
  swap_avg REAL, swap_p95 REAL, swap_max REAL,
  cores INTEGER,
  PRIMARY KEY (hour, agents)
);
