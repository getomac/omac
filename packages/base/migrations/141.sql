-- When omac last asked a project's companion to tidy its lessons (#2086): asked once, then again only after another lesson
-- was accepted. root: the project's. Written by packages/conversation/core/lessonsProposal.ts alone.
CREATE TABLE lesson_tidies (
  root TEXT PRIMARY KEY,
  asked_at REAL NOT NULL
);
