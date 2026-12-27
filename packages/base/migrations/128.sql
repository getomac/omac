-- The correction the companion drafts for a plan it would send back (#1993): the whole text its agent gets, shown on the
-- plan's card with the opinion and changed there before it goes; '' for none. Written by packages/conversation/core/decisions.ts alone.
ALTER TABLE decision_asked ADD COLUMN feedback TEXT NOT NULL DEFAULT '';
