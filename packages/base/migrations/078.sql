-- A project's resources (#1467): what its agents work on beside its folder, told in their brief and listed in Settings ›
-- Projects. kind: repo (ref: the path of a git checkout; the one at the project's root is its main repo, the one the
-- code brick runs), asana (ref: the gid of an Asana project), client (ref: the client's name, its connectors
-- google_<client>_read, hubspot_<client>_read), files (ref: a folder), url (ref: an address); label: what the user calls
-- it. root: the project's (project_settings.root), the triggers keep it when the project moves and drop its resources
-- when it goes. Written by packages/base/core/projectResources.ts alone. The repo of every project declared until now
-- is its resource repo.
CREATE TABLE project_resources (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  UNIQUE (root, kind, ref)
);
CREATE INDEX project_resources_root ON project_resources (root, position);
INSERT INTO project_resources (root, kind, ref, label, position)
  SELECT root, 'repo', root, '', 0 FROM project_settings;
CREATE TRIGGER project_resources_move AFTER UPDATE OF root ON project_settings WHEN OLD.root != NEW.root BEGIN
  UPDATE project_resources SET ref = NEW.root WHERE root = OLD.root AND kind = 'repo' AND ref = OLD.root;
  UPDATE project_resources SET root = NEW.root WHERE root = OLD.root;
END;
CREATE TRIGGER project_resources_drop AFTER DELETE ON project_settings BEGIN
  DELETE FROM project_resources WHERE root = OLD.root;
END;
