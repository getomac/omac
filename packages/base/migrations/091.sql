-- The decision a triage preparation proposes names its item (#1505, docs/TRIAGE.md): agent_proposals.item_id is the
-- triage_items row it covers, NULL for any other proposal. One proposal per item waits at a time: a new one for the same
-- item (its last message changed the deal) replaces the one still waiting. Written by
-- packages/conversation/core/agentProposals.ts alone.
ALTER TABLE agent_proposals ADD COLUMN item_id INTEGER;
CREATE INDEX agent_proposals_item ON agent_proposals (item_id) WHERE item_id IS NOT NULL;
-- triage_context.changed: when its body last changed (at is when a poll last carried it): the preparation runs on its own
-- cadence only when the context changed since its last run. Written by packages/conversation/core/triage.ts alone.
ALTER TABLE triage_context ADD COLUMN changed REAL;
UPDATE triage_context SET changed = at;
