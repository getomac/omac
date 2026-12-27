-- The icon of each project (#2011), a name of packages/base/core/projectIcons.ts beside its colour: given once and kept
-- under the project's root, changed in its settings; '' until it is given, at the next read. Written by
-- packages/base/core/projectColors.ts alone.
ALTER TABLE project_colors ADD COLUMN icon TEXT NOT NULL DEFAULT '';
