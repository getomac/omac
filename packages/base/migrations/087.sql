-- A routine handed to a Core handler (#1501): routines.handler names the handler registered by registerRoutineHandler
-- (packages/conversation/core/routines.ts) that takes the run's result instead of the inbox, and computes a brief added to
-- its prompt. '' for none. The omac MCP role its agent gets is the handler's, never the row's. Written by
-- packages/conversation/core/routines.ts alone.
ALTER TABLE routines ADD COLUMN handler TEXT NOT NULL DEFAULT '';
