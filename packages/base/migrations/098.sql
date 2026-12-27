-- The chains (#1582, docs/ARCHITECTURE.md « Les chaînes »): a routine may be a fixed chain source(s) → agent → omac output.
-- Its sources are read without any model (sources.ts); only the items new in the buffer go to its agent, in its prompt, and
-- a pass without any runs no agent. Written by packages/conversation/core/routines.ts and chain.ts alone.
-- routines.chain: 1 for a chain. sources: the JSON list of its sources, each {name, filters…} (gmail, calendar, asana, slack,
-- webhook:NAME); [] stands for every source card of its project. tools: 1 when its agent may use the reading tools (none by
-- default). last_pass / last_pass_at: the state of each card on its last pass (JSON), a pass without new items included.
ALTER TABLE routines ADD COLUMN chain INTEGER NOT NULL DEFAULT 0;
ALTER TABLE routines ADD COLUMN sources TEXT NOT NULL DEFAULT '[]';
ALTER TABLE routines ADD COLUMN tools INTEGER NOT NULL DEFAULT 0;
ALTER TABLE routines ADD COLUMN last_pass TEXT;
ALTER TABLE routines ADD COLUMN last_pass_at REAL;
-- routine_runs.items: the ids of source_items handed to a chain's agent on this run, taken (taken_at) once it ended well.
-- trace: what each card received and gave on this run (JSON).
ALTER TABLE routine_runs ADD COLUMN items TEXT NOT NULL DEFAULT '[]';
ALTER TABLE routine_runs ADD COLUMN trace TEXT;
-- The triage polls move onto the chain: the same handler and model, every source card of the project, the items in its prompt.
UPDATE routines SET chain = 1, sources = '[]', prompt_file = 'triage-chain.md'
  WHERE handler = 'triage' AND prompt_file = 'triage-poll.md';
