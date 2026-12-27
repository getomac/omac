CREATE TABLE repos (
  root TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  label TEXT NOT NULL,
  repo TEXT NOT NULL,
  user TEXT NOT NULL DEFAULT '',
  updated_at REAL,
  error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE prs (
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'merged', 'closed')),
  title TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL,
  review TEXT NOT NULL DEFAULT '',
  mergeable TEXT NOT NULL DEFAULT '',
  draft INTEGER NOT NULL DEFAULT 0,
  url TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  fork INTEGER NOT NULL DEFAULT 0,
  reviewers TEXT NOT NULL DEFAULT '',
  head TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  seen_at REAL NOT NULL,
  PRIMARY KEY (root, number)
);
CREATE TABLE checks (
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  ci TEXT NOT NULL,
  done INTEGER NOT NULL,
  total INTEGER NOT NULL,
  PRIMARY KEY (root, number)
);
CREATE TABLE issues (
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  assignees TEXT NOT NULL DEFAULT '',
  labels TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (root, number)
);
