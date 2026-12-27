-- What a text the user sent a companion answers straight away (#1995): the companion's message just before it in the same
-- conversation and when it was said, '' and null when another message of the user came between, or there is none. In the
-- row's signature with the text. Written by packages/conversation/core/decisions.ts alone.
ALTER TABLE companion_said ADD COLUMN asked TEXT NOT NULL DEFAULT '';
ALTER TABLE companion_said ADD COLUMN asked_at REAL;
