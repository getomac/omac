-- A project's project.yml (#1523): in a project folder that has no repo at its root, the file is the source of its
-- settings and resources, omac.db their index. project_files: the fingerprint (sha256) of the file last read or written
-- for the project at root (path, its project.yml), so that a pass rereads it only when it changed; error: why the last
-- reading was refused (an invalid file keeps the last valid values), '' when it was read. project_resources.repo: the
-- checkout a resource belongs to (an Asana project of one repo of the project), '' for the whole project. Written by
-- packages/base/core/projectFile.ts, projectSettings.ts and projectResources.ts alone.
CREATE TABLE project_files (
  root TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  sha TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT ''
);
ALTER TABLE project_resources ADD COLUMN repo TEXT NOT NULL DEFAULT '';
CREATE TRIGGER project_files_drop AFTER DELETE ON project_settings BEGIN
  DELETE FROM project_files WHERE root = OLD.root;
END;
CREATE TRIGGER project_files_move AFTER UPDATE OF root ON project_settings WHEN OLD.root != NEW.root BEGIN
  DELETE FROM project_files WHERE root = OLD.root;
END;
