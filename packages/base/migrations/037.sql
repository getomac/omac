-- The last time the whole list of open issues of the repo was read (every page): only an inventory that complete lets
-- the loop conclude that an issue is closed (#1009). updated_at is the last read of anything, whole or not.
ALTER TABLE repos ADD COLUMN issues_at REAL;
