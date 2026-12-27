-- The report a card was born of (#1560, docs/COCKPIT.md « À lire »): agent_proposals.message_id is the inbox message a
-- routine run or the companion posted after proposing it in the same run or turn, NULL for any other proposal. The
-- message then says « → This report created N cards in To do ». Written by packages/conversation/core/agentProposals.ts alone.
ALTER TABLE agent_proposals ADD COLUMN message_id INTEGER;
CREATE INDEX agent_proposals_message ON agent_proposals (message_id) WHERE message_id IS NOT NULL;
