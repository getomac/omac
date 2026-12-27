-- The colour of each project (one of the cockpit's 9 --project-N slots), given once and kept: a new project takes a
-- slot no project holds, and once all are taken the least held from slot 0. Written by packages/base/core/projectColors.ts alone.
CREATE TABLE project_colors (
  project TEXT PRIMARY KEY,
  slot INTEGER NOT NULL
);
