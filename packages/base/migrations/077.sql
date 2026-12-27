-- What an agent proposes to write outside omac (#1469, the omac MCP tool propose): a kind of action a brick registered and
-- runs, its fields, its reason; nothing runs before the user's answer. state: pending (the card waits), accepted or
-- modified (the user said yes, as proposed or with fields changed, the run under way), done (run), failed (run, it
-- failed: result says why), refused (the user said no). fields: what runs (JSON); proposed: the fields as the agent gave
-- them, kept when the user changed them; grp: the agent's turn, accepted at once; by: who answered. The companion's POST to
-- the cockpit's API (#1421) is the kind cockpit: its cards move here with their ids. Written by
-- packages/conversation/core/agentProposals.ts alone.
CREATE TABLE agent_proposals (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '{}',
  proposed TEXT NOT NULL DEFAULT '',
  why TEXT NOT NULL DEFAULT '',
  grp TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'pending',
  result TEXT NOT NULL DEFAULT '',
  by TEXT NOT NULL DEFAULT '',
  created REAL NOT NULL,
  answered REAL,
  ran_at REAL
);
CREATE INDEX agent_proposals_state ON agent_proposals (state, created);
CREATE INDEX agent_proposals_grp ON agent_proposals (grp);
INSERT INTO agent_proposals (id, root, path, source, kind, fields, why, grp, state, result, by, created, answered, ran_at)
  SELECT id, root, '', '', 'cockpit', json_object('route', route, 'body', body), why, 'cockpit-' || id,
    CASE state WHEN 'running' THEN 'failed' ELSE state END,
    CASE WHEN state = 'done' THEN code || char(10) || answer WHEN state = 'running' THEN 'interrupted' ELSE answer END,
    CASE WHEN answered IS NULL THEN '' ELSE 'user' END, created, answered, CASE WHEN state IN ('done', 'failed', 'running') THEN answered END
  FROM cockpit_actions;
DROP TABLE cockpit_actions;
