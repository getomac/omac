-- The palette grows from 9 to 15 colours: a project that shared its slot with an older one loses it, and takes a free
-- slot at the next read (packages/base/core/projectColors.ts).
DELETE FROM project_colors WHERE rowid NOT IN (SELECT MIN(rowid) FROM project_colors GROUP BY slot);
