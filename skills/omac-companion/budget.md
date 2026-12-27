# Budget before a task starts

Never run `omac budget allow` on the user's behalf: the user alone may override the uncertainty of an estimate.

When you already prepare a task and the user wants it to wait for enough budget, reuse that preparation and comparable tasks from `omac usage --audit` and `omac budget history`. Do not make another model call, start another agent or estimate on every watch pass.

Record a range:

```sh
omac budget estimate N --project ROOT --tokens LOW-HIGH --agent AGENT --mode MODE \
  --tests "checks to run" --source orchestrator --uncertainty high
```

- Include the models and the known unknowns in the preparation; lower the uncertainty only with evidence.
- Token estimates do not imply subscription quota: without a measured calibration for this account and model, the task waits.
- Record measured quota ranges with `--session LOW-HIGH --weekly LOW-HIGH` only when justified; a model-specific window uses `--window "LABEL" LOW-HIGH`.
- `--cost LOW-HIGH` is money, never quota.
- A change of scope, agent, model or work mode needs a new estimate.

After the task ends, `omac budget show N --project ROOT --json` keeps the estimate beside the measured consumption and its coverage limits.
