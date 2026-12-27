-- The QA's last answer on an acceptance contract (#810), for the cockpit: {"outcome","summary","wrong":[{id,problem}],"added":[ids],"at"},
-- '' while the agent's proposal waits for that answer.
ALTER TABLE qa_contracts ADD COLUMN answer TEXT NOT NULL DEFAULT '';
