-- The last steps of the guided first start (#2096, docs/COCKPIT.md § Premiers pas).
-- first_start.repos: the GitHub repositories she chose, each cloned as a project (a JSON list of {repo, state: cloning, done
-- or failed, root, error}). Their projects do not close the screen. Written by packages/code/core/firstStart.ts alone.
ALTER TABLE first_start ADD COLUMN repos TEXT NOT NULL DEFAULT '[]';
-- The phones linked by a QR code (packages/cockpit/core/phoneLink.ts, its one writer), one row per code shown: device the
-- hash of its token (serve.devices; the token itself is never here), name the device's, shown_at when its code was last
-- on a page, arrived_at when the phone itself opened omac with it (NULL: never scanned, the device is revoked) and label
-- what it is (iPhone, Android), test_* the notification tried on it: its id, when it left, when the phone said it got it.
CREATE TABLE phone_links (
  device TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at REAL NOT NULL,
  shown_at REAL NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  arrived_at REAL,
  test_id TEXT NOT NULL DEFAULT '',
  test_sent_at REAL,
  test_received_at REAL
);
