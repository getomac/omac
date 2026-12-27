-- The companion's proposals in Slack (#1601, docs/ARCHITECTURE.md « Le bot Slack d'un compagnon »): each card a slack-bot
-- credential posted in its conversation with the user, its message (channel, ts) to update, and `shown`, the state it last
-- showed (state and result), so that a card answered anywhere is updated once. Written by
-- packages/conversation/core/slackBot.ts alone.
CREATE TABLE slack_cards (
  credential_id INTEGER NOT NULL,
  proposal_id INTEGER NOT NULL,
  channel TEXT NOT NULL,
  ts TEXT NOT NULL,
  shown TEXT NOT NULL,
  at REAL NOT NULL,
  PRIMARY KEY (credential_id, proposal_id)
);
