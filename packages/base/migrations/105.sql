-- A mission's team as a group conversation (#1637, packages/code/core/missions.ts): a specialist leaves the team, by itself
-- (left_by 'self': a connector of its metier missing) or ended by the lead ('lead': replaced, done, off topic), at left_at
-- and for left_reason, kept in the history; replaces, the id of the specialist a newcomer replaces. A teammate's message
-- answers another (reply_to, the id of its thread's first message); a wait opens a thread on the message it asked with
-- (message_id). Written by packages/code/core/missions.ts alone. Only new columns.
ALTER TABLE mission_specialists ADD COLUMN left_at REAL;
ALTER TABLE mission_specialists ADD COLUMN left_by TEXT NOT NULL DEFAULT '';
ALTER TABLE mission_specialists ADD COLUMN left_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE mission_specialists ADD COLUMN replaces INTEGER;
ALTER TABLE mission_messages ADD COLUMN reply_to INTEGER;
ALTER TABLE mission_waits ADD COLUMN message_id INTEGER;
