-- The decisions the user takes on the cards of the companion's chat (#1513). user_decisions.decided_by: 'companion' for a
-- decision relayed by relay_decision on the user's quoted words, 'user' for a click on the card (no quote). decision_asked.
-- opinion: the companion's short opinion on a point, shown on its card, kept with the question asked (a point asked again
-- keeps it). Written by packages/conversation/core/decisions.ts alone.
ALTER TABLE user_decisions ADD COLUMN decided_by TEXT NOT NULL DEFAULT 'companion';
ALTER TABLE decision_asked ADD COLUMN opinion TEXT NOT NULL DEFAULT '';
