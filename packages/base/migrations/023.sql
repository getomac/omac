CREATE TABLE issue_groups (
  root TEXT NOT NULL,
  number TEXT NOT NULL,
  primary_number TEXT NOT NULL,
  position INTEGER NOT NULL,
  action TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (root, number)
);
