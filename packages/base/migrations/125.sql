-- The messages exchanged with a companion's bot in a messaging app, for a project whose companion runs its threads apart
-- (#1981): channel and ts name the message as in companion_cards (Slack's channel and ts, a thread's by its root;
-- Telegram's chat and message id), thread is the companion's thread it went to or came from (companion_threads.id),
-- by_user 1 for one the user wrote: the last of them says which thread a plain message goes on. Written by
-- packages/conversation/core/companionChannel.ts alone.
CREATE TABLE companion_channel_messages (
  credential_id INTEGER NOT NULL,
  channel TEXT NOT NULL,
  ts TEXT NOT NULL,
  thread TEXT NOT NULL,
  by_user INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (credential_id, channel, ts)
);
