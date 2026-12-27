
Acceptance contract (before any code): write what "done" means for #{number} and how it is checked, then have it agreed.
1. List the criteria the issue states and a browser or `curl` can verify, one entry each: `id` ("c1", "c2"…), `criterion`, `how` (what a browser or `curl -s` does to check it). Nothing the issue does not state.
2. Run, with a Bash timeout of 600000 ms (a short read-only QA answers before it returns):
omac report --status contract --criteria - <<'JSON'
[{"id": "c1", "criterion": "<what must be true>", "how": "<what a browser or curl does to check it>"}]
JSON
3. It answers "agreed": start the code. It answers an amendment (criteria wrong or missing): fix your list, keeping every id it gives you, and run the command again. A second amendment goes to me and you stop.
4. Once agreed, acceptance.json is frozen: do not edit it, and never write `passes` (only the QA run does). A change is proposed with `omac report --status blocked --question … --option …`: I decide, and if I agree I reopen the contract for you to write it again.
