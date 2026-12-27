-- The workspaces (#1679, docs/WORKSPACES.md): a name and a colour slot (the projects' palette), the defaults its projects take for the keys
-- they do not set themselves (settings, a JSON {PROJECT_X: value}: Claude account, pool, GitHub account, machine) and
-- whether its notifications reach the phone (phone, 1 or 0). A project belongs to the one its PROJECT_WORKSPACE names, to
-- `work` when it names none or one gone. Written by packages/base/core/workspaces.ts alone.
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  settings TEXT NOT NULL DEFAULT '{}',
  phone INTEGER NOT NULL DEFAULT 1
);
INSERT INTO workspaces (id, name, color, position) VALUES ('work', 'Travail', 0, 0);
