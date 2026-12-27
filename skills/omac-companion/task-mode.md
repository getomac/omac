# The work mode of a task

Chosen once, when the task starts (`start`, `mode`), apart from how tasks chain (the loop profile). Three things differ, and an issue's length proves none of them:

- **the need is specified**: acceptance criteria, scope. Long and rich does not make the approach technical;
- **the approach is verified**: you or the issue's author checked it against the current code (files, functions, behaviors named and read), not guessed;
- **unknowns remain**: a technical choice to settle, an assumption not read in the code, a possible impact elsewhere.

| Mode | When | What the agent does |
| --- | --- | --- |
| `code` | specified and verified, no unknown left | checks the files and assumptions locally, implements and tests; tests, criteria, report and permissions stay required |
| `plan-code` | unknowns remain | its plan covers those unknowns and their implications only; you never redo it |
| empty | unsure | the project's default; never change `omac modes default` |

The user's explicit mode wins over your choice; you may recommend another. Classify from what you already read, with no extra model call. The plan is the user's to approve, never yours.
