-- When a merged PR was merged (GitHub mergedAt), for the merged_at column of tasks.tsv.
ALTER TABLE prs ADD COLUMN merged_at TEXT NOT NULL DEFAULT '';
