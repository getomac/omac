-- Every repo of a project runs (#1526): project_resources.settings, the PROJECT_* / OMAC_* settings of one repo of the
-- project (its PROJECT_DEV, PROJECT_TEST, PROJECT_START_ENV…), a JSON object applied by project_load after the project's
-- own; '{}' for every other resource and for the repo at the project's root, whose settings are the project's. Written by
-- packages/base/core/projectResources.ts and projectFile.ts alone.
ALTER TABLE project_resources ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';
