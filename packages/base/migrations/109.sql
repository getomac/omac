-- A routine's script (#1721, docs/ARCHITECTURE.md « Budget, leçons, routines et workers »): one command line that
-- `omac routine run` runs itself in the project's root before the agent, its stdout handed to the agent's prompt; empty for
-- none. Set by the user alone (the cockpit, a routine file's header). Written by packages/conversation/core/routines.ts alone.
ALTER TABLE routines ADD COLUMN script TEXT NOT NULL DEFAULT '';
