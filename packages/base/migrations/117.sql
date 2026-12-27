-- An item of the incoming triage handed to the companion of its project (#1885, docs/TRIAGE.md § 8): handed_to is that
-- project's root ('' while the triage's own project prepares it), handed_at when it was handed, delivered_at when the
-- message carrying it reached the companion's queue. A handed item waits for that companion's card or verdict; one left
-- without any past OMAC_TRIAGE_HANDOFF_HOURS from its delivery (or its handing, when never delivered) turns 'back': it is
-- only signalled to the user, never prepared by the triage, handed_to kept to say where it went. A new last message
-- clears the three. Written by packages/conversation/core/triage.ts alone.
ALTER TABLE triage_items ADD COLUMN handed_to TEXT NOT NULL DEFAULT '';
ALTER TABLE triage_items ADD COLUMN handed_at REAL;
ALTER TABLE triage_items ADD COLUMN delivered_at REAL;
-- The names of the Gmail user labels of a thread's messages read (#1885), a JSON list ('[]' for another source or when they could
-- not be read): a label a project declares (a resource gmail) tells that project. source_items written by
-- packages/conversation/core/sources.ts alone, triage_items by triage.ts alone.
ALTER TABLE source_items ADD COLUMN labels TEXT NOT NULL DEFAULT '[]';
ALTER TABLE triage_items ADD COLUMN labels TEXT NOT NULL DEFAULT '[]';
