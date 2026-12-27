-- A PR's CI that GitHub failed without running it (#1318): 1 when every failed check of its last commit is a job that ended
-- within NOT_STARTED_SECONDS of its start (jobs refused for GitHub billing: 1 to 2 s, no log). Written by packages/code/core/github.ts with
-- the CI; the loop counts such a fail neither as a failure of the code nor sends it back to the agent.
ALTER TABLE checks ADD COLUMN unstarted INTEGER NOT NULL DEFAULT 0;
