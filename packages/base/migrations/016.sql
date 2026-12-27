-- Why the base's CI is red when it is the runner's fault, not a test's (#584): the step it
-- stopped in (Set up job, a checkout), empty otherwise.
ALTER TABLE repos ADD COLUMN base_infra TEXT NOT NULL DEFAULT '';
