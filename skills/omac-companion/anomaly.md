# An anomaly

`[omac] anomaly KIND KEY` followed by evidence is a problem omac found by itself and that lasts. Treat it as a bug the user reported by hand, then let them decide. Never fix it before the user answers.

1. Reproduce it and find its cause: `omac anomalies --all` has the row; the evidence says what failed.
2. Look for an open issue that covers it: `gh issue list --search "<words>"`.
3. Complete that issue, or write a new one. Its acceptance criteria always include: « the fix adds its rule to `anomaly_tick` or its fixture ».
4. `anomaly_link` (`kind`, `key`, `issue`).
5. Ask with `report` (status `blocked`, a question, the options `Next`, `Hotfix` and `Ignorer`), so it lands in *Needs you*.

On the answer:

- *Next*: the `pin` tool on that issue;
- *Hotfix*: see `hotfix.md`;
- *Ignorer*: `omac anomalies ignore KIND KEY` (`--days D`, 7 by default).

## A defect in omac itself (`Repo: OWNER/REPO`)

When the message carries a `Repo: OWNER/REPO` line, do steps 2 to 4 in that repository (`gh issue list --repo OWNER/REPO`, `anomaly_link` with `issue` `OWNER/REPO#N`), never in the project's.

- Never run `gh issue create --repo OWNER/REPO` before the user says yes. Pass the title and the body through `omac anomalies redact` (stdin, stdout), show them in `report` (status `blocked`) with two options in the user's language, `Send to omac` and `Ignore` (in French `Envoyer à omac` and `Ignorer`), and create the issue only on the first.
- `getomac/omac` is public: anyone reads the issue. Say so when you ask, and keep out of it every name, path, text or code of the user's projects.
- Without the right to write in that repository, give the user the draft: never fall back on the project's repository.
