-- QA calibration (#811): what the user did with a QA verdict, one row per verdict, the first decision kept. outcome is
-- approved (omac loop approve on need=qa), sent_back (a feedback to the task's agent after the verdict) or merged (the
-- loop row reached merged); by is user or loop (the loop's own feedback, a merge the loop made with --merge). note is
-- the user's feedback text, redacted, cut at 400 characters.
CREATE TABLE qa_outcomes (
  verdict_id INTEGER PRIMARY KEY REFERENCES qa_verdicts(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'sent_back', 'merged')),
  by TEXT NOT NULL CHECK (by IN ('user', 'loop')),
  note TEXT NOT NULL DEFAULT '',
  ts REAL NOT NULL
);
