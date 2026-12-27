-- An action asked on a card while another runs waits for it (#1041): `after` is the id of the job it waits for, set
-- until it starts. A job still waiting when the server stops never ran, and is failed at the next start.
ALTER TABLE jobs ADD COLUMN after TEXT;
