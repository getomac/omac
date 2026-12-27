-- A quiet notice of omac (#1613): a card done without needing the agent (a mail, an Asana change, a Slack message done; a
-- card the user did themselves). It never opens a turn by itself (heldDue skips it): it goes grouped with the next text the
-- agent is sent (packages/agents/core/held.ts, heldQuiet).
ALTER TABLE held_messages ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0;
