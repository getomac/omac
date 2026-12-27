-- The companion's calls to the cockpit's API that write (#1421, the omac MCP tool cockpit_action): each POST waits on the
-- user's yes on a card in the companion's chat, then runs with the Core's token. state: pending (the card waits), running
-- (said yes, the call under way), done (run: code and answer kept), failed (run, the server unreachable), refused (the
-- user said no). Written by core/cockpitActions.ts alone.
CREATE TABLE cockpit_actions (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  method TEXT NOT NULL,
  route TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  why TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'pending',
  code INTEGER,
  answer TEXT NOT NULL DEFAULT '',
  created REAL NOT NULL,
  answered REAL
);
CREATE INDEX cockpit_actions_root ON cockpit_actions (root, created);
