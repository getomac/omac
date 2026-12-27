-- What waits on the user is ranked by importance and urgency (#1506): importance 0 (noise) to 3 (critical) and due_at,
-- the deadline in epoch seconds or NULL. agent_proposals.importance is 1 unless the agent says; inbox_messages.importance
-- is NULL unless the author says (an important message then counts as 2, any other as 1). Written by
-- packages/conversation/core/agentProposals.ts and packages/conversation/core/inbox.ts alone.
ALTER TABLE agent_proposals ADD COLUMN importance INTEGER NOT NULL DEFAULT 1;
ALTER TABLE agent_proposals ADD COLUMN due_at REAL;
ALTER TABLE inbox_messages ADD COLUMN importance INTEGER;
ALTER TABLE inbox_messages ADD COLUMN due_at REAL;
