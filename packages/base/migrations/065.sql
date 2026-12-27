-- Each point the companion read (#1325, docs/COCKPIT.md « Le compagnon, point de validation unique »): its id, its question (the task, the kind and the text, as a
-- fingerprint) and when it arrived. A point asked again under a new id (the report gone then back, a batch item's new
-- session) is the same decision: relay_decision takes the old id for the new point and the user's words written since the
-- question first arrived. Rows older than a day are dropped. Written by core/decisions.ts alone.
CREATE TABLE decision_asked (
  id TEXT PRIMARY KEY,
  asked TEXT NOT NULL,
  since REAL NOT NULL,
  seen_at REAL NOT NULL
);
CREATE INDEX decision_asked_asked ON decision_asked (asked, since);
