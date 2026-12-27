-- What a scheduler worker costs (#1034): the runs skipped because their input had not changed, the CPU seconds of the
-- worker and its children (user, system) and the processes started while it ran, in total and for the last run.
-- procs stays NULL where the machine cannot count them (not Linux).
ALTER TABLE scheduler_tasks ADD COLUMN skips INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scheduler_tasks ADD COLUMN cpu_user REAL NOT NULL DEFAULT 0;
ALTER TABLE scheduler_tasks ADD COLUMN cpu_system REAL NOT NULL DEFAULT 0;
ALTER TABLE scheduler_tasks ADD COLUMN procs INTEGER;
ALTER TABLE scheduler_tasks ADD COLUMN last_cpu_user REAL;
ALTER TABLE scheduler_tasks ADD COLUMN last_cpu_system REAL;
ALTER TABLE scheduler_tasks ADD COLUMN last_procs INTEGER;
ALTER TABLE scheduler_tasks ADD COLUMN since REAL;
