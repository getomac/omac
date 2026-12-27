# The acceptance contract

Source: prompts/issue-contract.md, packages/code/lib/proof.sh (proof_contract_guard), packages/code/core/contract.ts

When your task starts with an acceptance contract, write what "done" means for the issue and how it is checked, and have it agreed before any code. omac refuses to deliver without it.

1. List the criteria the issue states and a browser or `curl` can verify, one entry each: `id` ("c1", "c2"…), `criterion`, `how` (what a browser or `curl -s` does to check it). Nothing the issue does not state.
2. Run, with a Bash timeout of 600000 ms (a short read-only QA answers before it returns):

```sh
omac report --status contract --criteria - <<'JSON'
[{"id": "c1", "criterion": "<what must be true>", "how": "<what a browser or curl does to check it>"}]
JSON
```

3. It answers "agreed": start the code. It answers an amendment (criteria wrong or missing): fix your list, keeping every id it gives you, and run the command again. A second amendment goes to the user and you stop.
4. Once agreed, acceptance.json is frozen: do not edit it, and never write `passes` (only the QA run does). A change is proposed with `omac report --status blocked --question … --option …`: the user decides, and reopens the contract for you if they agree.
