-- A project folder's routines/<name>.md (#1524): in a project folder that has no repo at its root, each routine is a file,
-- its source (cron, agent, model, active in its header, the prompt in its body); omac.db keeps its runs and next_at.
-- routines.file: the file's name under ROOT/routines/ ('' for a routine kept in omac.db alone). routine_files: the
-- fingerprint (sha256) of each file last read or written, so that a beat rereads it only when it changed; error: why it
-- was refused, '' when it was read. Written by packages/conversation/core/routines.ts alone.
ALTER TABLE routines ADD COLUMN file TEXT NOT NULL DEFAULT '';
CREATE TABLE routine_files (
  root TEXT NOT NULL,
  file TEXT NOT NULL,
  sha TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (root, file)
);
