-- A task of another tool handed from « My tasks » (#2109, docs/ARCHITECTURE.md § « Mes tâches »): the line keeps only the
-- link between it and the work asked. source: the tool ('' the line is omac's own, asana); outside_id: the task there;
-- outside_link: its page. title is what was asked, note and due stay empty (they are read there); root is '' while the user has a task of
-- no project of omac. state done with closed_at null: whoever had it is done, the user has not said whether to close it there.
-- One line per task at a time: the last one (packages/code/core/checklist.ts, still the only writer).
ALTER TABLE checklist_lines ADD COLUMN source TEXT NOT NULL DEFAULT '';
ALTER TABLE checklist_lines ADD COLUMN outside_id TEXT NOT NULL DEFAULT '';
ALTER TABLE checklist_lines ADD COLUMN outside_link TEXT NOT NULL DEFAULT '';
ALTER TABLE checklist_lines ADD COLUMN closed_at REAL;
CREATE INDEX checklist_lines_outside ON checklist_lines (source, outside_id) WHERE source != '';
