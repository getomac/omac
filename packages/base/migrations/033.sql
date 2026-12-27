-- The Asana task gids named in an issue's body (comma-separated), for the asana_tasks column of tasks.tsv.
ALTER TABLE issues ADD COLUMN asana_tasks TEXT NOT NULL DEFAULT '';
