# Proposing a lesson

Source: packages/code/lib/proof.sh (cmd_report), packages/conversation/lib/lessons.sh, packages/conversation/core/lessons.ts

If your task taught something every agent of the project should know from now on (a pitfall, a convention nobody wrote down), propose it:

```sh
omac report --lesson "<one sentence, 300 characters at most>"
```

It is only proposed: the user accepts it or not in the inbox, and an accepted lesson goes into every later task's brief. No client name, no figure, no secret in it, and nothing when there is nothing durable to say. Repeat `--lesson` for more than one.
