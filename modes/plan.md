
## Mode: plan

Write an implementation plan only, about what is still uncertain: the technical unknowns and what they imply. What the issue already settles is taken as given, not copied back.

Start the plan with a `## Summary` section: 3 to 5 plain lines on what you will do, how, and what changes for the user. The plan holds the files touched (paths and lines), the steps, and how to check each one. Change no file: I review the plan, then tell you to code. If it depends on a choice of mine, ask it first with `omac report --status blocked --question … --option …` and stop, then call ExitPlanMode once I have answered, with the answer in the plan; never both in the same turn, since the plan would be approved before I answer.
