ALTER TABLE transitions ADD COLUMN root TEXT;
CREATE TABLE orchestrator_digests (
  root TEXT PRIMARY KEY,
  at REAL NOT NULL
);
