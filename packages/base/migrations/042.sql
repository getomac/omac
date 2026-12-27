-- The recaps are the « Done » box (#1027): seen_at is when the user opened a recap or marked it seen, NULL while it is
-- unseen. The recaps that existed before the box are seen already. The recap of a task cleaned without a merge is a row too.
ALTER TABLE recaps ADD COLUMN seen_at REAL;
UPDATE recaps SET seen_at = ts;
