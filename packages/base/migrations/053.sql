-- What the orchestrator reads of its tasks without GitHub nor a model (#1140). The checks a PR failed on (their names, comma
-- separated, written by packages/code/core/github.ts with the CI), and the facts a task's agent leaves for its orchestrator
-- (MCP tool note_orchestrator, role task): written by core/facts.ts only, told to the orchestrator with its next digest
-- (told_at), never as an instruction of the user.
ALTER TABLE checks ADD COLUMN failed TEXT NOT NULL DEFAULT '';
CREATE TABLE agent_facts (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  path TEXT NOT NULL,
  text TEXT NOT NULL,
  at REAL NOT NULL,
  told_at REAL
);
CREATE INDEX agent_facts_root ON agent_facts(root, told_at, at);
CREATE INDEX agent_facts_path ON agent_facts(path, at);
