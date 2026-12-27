-- The setup audit is gone (#1388): no Start waits on it any more, so the Starts it held (setup-held) go with it.
DELETE FROM state_rows WHERE domain = 'setup-held';
DELETE FROM state_puts WHERE domain = 'setup-held';
