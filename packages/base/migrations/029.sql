-- Who reviewed an open PR (their latest review: approved, changes requested or a comment), so your own review dims it until merged.
ALTER TABLE prs ADD COLUMN reviewed_by TEXT NOT NULL DEFAULT '';
