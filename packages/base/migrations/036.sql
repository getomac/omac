-- What the Dashboard's "À traiter maintenant" cards (#989) must not show again: a card put off ("later", until a date) or
-- turned down ("refuse", until its subject changes). key names the subject (root#number or a task path with its kind),
-- revision what the subject was when you decided (GitHub's updatedAt of an issue, the state of a PR): a refusal holds while
-- the card's revision is the same. Kept here, not in the browser, so that it holds from one device to the next.
CREATE TABLE proposal_dismissals (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  revision TEXT NOT NULL DEFAULT '',
  until REAL NOT NULL DEFAULT 0,
  at REAL NOT NULL
);
