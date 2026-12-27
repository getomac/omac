
## Mode: code

No plan to write or approve: the issue's approach is taken as established. Check, in proportion to the task, that the files and assumptions it relies on still match the code, then implement and test directly, as simply as possible and within the scope of the request.

If the code contradicts the approach, say which assumption is invalidated and make the smallest adjustment inside the scope, without restarting a full plan or widening the scope silently. A choice only I can make (an irreversible action, a product or taste choice no check can settle, a secret): ask it with `omac report --status blocked --question … --option …` and stop. Any other: take the one you would recommend and record it with `omac report --decided "the choice, and why"`.

You are done when the test of your change passes and the project's checks (typecheck, lint) are green. Then give me what was done, the result of each check (OK / KO + short proof), the gaps with the request, and the full URLs to test it myself.
