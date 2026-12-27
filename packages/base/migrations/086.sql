-- A proposal can carry a question to settle before acting (#1504): agent_proposals.question, the agent's question, and
-- agent_proposals.reply, the user's answer to it, kept and told to the agent; '' when there is none. Written by
-- packages/conversation/core/agentProposals.ts alone.
ALTER TABLE agent_proposals ADD COLUMN question TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_proposals ADD COLUMN reply TEXT NOT NULL DEFAULT '';
