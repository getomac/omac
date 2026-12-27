-- lessons.scope (#1508, docs/TRIAGE.md): '' for a lesson every agent of the project gets in its brief, 'triage' for one
-- only the incoming triage's poll and preparation get (a preference of the triage, seeded by the metier or learned from the
-- answers). Written by packages/conversation/core/lessons.ts alone.
ALTER TABLE lessons ADD COLUMN scope TEXT NOT NULL DEFAULT '';
