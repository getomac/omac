-- The projects pinned in the cockpit's rail (#1934), per workspace, in the order they were pinned: the same pins on every
-- device. Under the project's root (renamed without losing its pin); moved with it (projectMove.ts), dropped with it.
-- Written by packages/base/core/projectPins.ts alone.
CREATE TABLE project_pins (
  workspace TEXT NOT NULL,
  root TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (workspace, root)
);
CREATE TRIGGER project_pins_drop AFTER DELETE ON project_settings BEGIN
  DELETE FROM project_pins WHERE root = OLD.root;
END;
