-- A task has a generation and a collection a sequence (#1010): gen counts the changes of a row; state_puts keeps, per
-- domain, its revision (rev: every change that reaches the rows), the puts it took (puts: only what put.ts or the Core
-- wrote, which is what keeps an older TSV file from coming back in), the collections handed out (issued) and the last
-- one applied (seq): an older collection is rejected in the transaction that would apply it. projected is the last
-- revision written to the TSV projection, header its columns.
ALTER TABLE state_rows ADD COLUMN gen INTEGER NOT NULL DEFAULT 1;
ALTER TABLE state_puts ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE state_puts ADD COLUMN puts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE state_puts ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE state_puts ADD COLUMN issued INTEGER NOT NULL DEFAULT 0;
ALTER TABLE state_puts ADD COLUMN projected INTEGER NOT NULL DEFAULT 0;
ALTER TABLE state_puts ADD COLUMN header TEXT NOT NULL DEFAULT '';
UPDATE state_puts SET rev = 1, puts = 1, projected = 1;
