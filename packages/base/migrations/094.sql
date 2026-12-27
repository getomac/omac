-- The To-do feed (#1540, docs/COCKPIT.md « À traiter »): what the user did to a card besides its action, by the card's
-- key (proposal:ID, point:ID, a product's card key). snoozed_until: put off to that time (NULL: in the feed); woken_at:
-- when the scheduler's feed pass brought it back and told the user; dismissed_at: set aside; vote: thumbs up or down,
-- kept for the triage's learning (#1507–#1509), with the card's title and source. Written by
-- packages/conversation/core/feed.ts alone.
CREATE TABLE feed_marks (
  key TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  snoozed_until REAL,
  snoozed_at REAL,
  woken_at REAL,
  dismissed_at REAL,
  vote TEXT NOT NULL DEFAULT '' CHECK (vote IN ('', 'up', 'down')),
  voted_at REAL,
  at REAL NOT NULL
);
CREATE INDEX feed_marks_snoozed ON feed_marks (snoozed_until) WHERE snoozed_until IS NOT NULL;
