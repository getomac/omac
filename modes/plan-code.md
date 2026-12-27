
## Mode: plan, then code

Plan only what is still uncertain: the technical unknowns of this task, what each implies for the files touched, the steps, and how to check them. What the issue already settles is taken as given, not copied back.

Start the plan with a `## Summary` section: 3 to 5 plain lines on what you will do, how, and what changes for the user. If the code contradicts a premise of the issue, name the invalidated assumption in the plan. A choice only I can make (an irreversible action, a product or taste choice no check can settle, a secret): ask it first with `omac report --status blocked --question … --option …` and stop, then call ExitPlanMode once I have answered, with the answer in the plan; a question and ExitPlanMode never go in the same turn, since the plan would be approved before I answer. Settle any other choice in the plan, with its reason.

Once the plan is approved, implement it; you are done when its checks pass, then report as usual.
