-- omac.db is the one copy of the state (#1378): no TSV file is written back from it any more, so the revision of the last
-- projection (projected) goes. state_rows (packages/code/lib/state.sh) reads a domain in the order of its columns (header): the domains
-- the Core wrote without them get those of HEADLESS (packages/base/core/store.ts).
ALTER TABLE state_puts DROP COLUMN projected;
UPDATE state_puts SET header = 'key' || char(9) || 'status' || char(9) || 'since' || char(9) || 'turn' WHERE domain = 'agent-since' AND header = '';
UPDATE state_puts SET header = 'key' || char(9) || 'at' WHERE domain = 'agent-seen' AND header = '';
UPDATE state_puts SET header = 'key' || char(9) || 'need' WHERE domain = 'pr-needs' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'attention' WHERE domain = 'attention-told' AND header = '';
UPDATE state_puts SET header = 'key' || char(9) || 'count' WHERE domain = 'ci-fixes' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'root' || char(9) || 'number' || char(9) || 'title' || char(9) || 'branch' || char(9) || 'env' || char(9) || 'agent' || char(9) || 'mode' || char(9) || 'state' || char(9) || 'chrome' || char(9) || 'auto' WHERE domain = 'setup-held' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'root' || char(9) || 'number' || char(9) || 'title' || char(9) || 'branch' || char(9) || 'env' || char(9) || 'agent' || char(9) || 'mode' || char(9) || 'chrome' || char(9) || 'auto' || char(9) || 'change' || char(9) || 'handoff' || char(9) || 'state' || char(9) || 'reason' || char(9) || 'since' || char(9) || 'tries' WHERE domain = 'stack-held' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'since' || char(9) || 'number' || char(9) || 'title' || char(9) || 'branch' || char(9) || 'env' || char(9) || 'agent' || char(9) || 'mode' || char(9) || 'chrome' || char(9) || 'auto' WHERE domain = 'agent-starting' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'root' || char(9) || 'branch' || char(9) || 'pr' || char(9) || 'drafted' || char(9) || 'since' WHERE domain = 'parked' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'root' || char(9) || 'branch' || char(9) || 'kind' || char(9) || 'since' || char(9) || 'activity' WHERE domain = 'asleep' AND header = '';
UPDATE state_puts SET header = 'number' WHERE domain LIKE 'next-%' AND header = '';
UPDATE state_puts SET header = 'project' || char(9) || 'root' || char(9) || 'branch' || char(9) || 'base' || char(9) || 'ahead' || char(9) || 'behind' || char(9) || 'dirty' || char(9) || 'origin' || char(9) || 'served' || char(9) || 'pending' WHERE domain = 'checkouts' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'root' || char(9) || 'files' || char(9) || 'summary' WHERE domain = 'task-facts' AND header = '';
UPDATE state_puts SET header = 'path' || char(9) || 'root' || char(9) || 'branch' || char(9) || 'issue' || char(9) || 'worker' || char(9) || 'epoch' || char(9) || 'lease' || char(9) || 'session' || char(9) || 'ahead' || char(9) || 'added' || char(9) || 'removed' || char(9) || 'dirty' || char(9) || 'unpushed' || char(9) || 'upstream' || char(9) || 'head' || char(9) || 'front' || char(9) || 'dev' || char(9) || 'stack' || char(9) || 'port' || char(9) || 'unpublished' WHERE domain = 'remote-tasks' AND header = '';
UPDATE state_puts SET header = 'root' || char(9) || 'number' || char(9) || 'primary' || char(9) || 'position' || char(9) || 'state' || char(9) || 'after' || char(9) || 'branch' || char(9) || 'path' || char(9) || 'base' || char(9) || 'head' || char(9) || 'at' WHERE domain = 'batches' AND header = '';
