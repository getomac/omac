-- How far the run of an accepted card went (#1988): agent_proposals.progress, '' for a card answered before this column, {}
-- once accepted, then JSON with began (when its run began) and what its kind noted on the way (the issue it created…), so
-- that a card whose run omac's stop cut is settled at the next start. Written by packages/conversation/core/agentProposals.ts alone.
ALTER TABLE agent_proposals ADD COLUMN progress TEXT NOT NULL DEFAULT '';
