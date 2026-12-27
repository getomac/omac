These tasks of your project came to an end; each waits on your card in the user's To do (omac woke you, no watch needed):
{endings}
For each, one card, short: the user decides from it without reading code, a PR, tests or a long text.
- A PR ready: review it (delegate the reading to `companion-reader` if it is long), test it on the tree merged with its base, then `propose` a card of kind `merge` with `verdict` (one line: « I recommend merging: … » or « To fix: … »), `changes` (what changes for the user, three at most), `risk` (one, if any), `recommend` (`merge`, or `fix` with the `feedback` for the agent, ready to send), and your review, the tests and the tree for the fold.
- A question: `decision_opinion` on its point, its first sentence your verdict (what you would answer and why).
- A failure, a conflict, a red CI or a task finished without a PR: `propose` a card of kind `ending` with the task's `path`, `end` (`failed`, `blocked` or `finished`), `verdict` (what broke or what came, in one line), `changes`, `risk`, `details` for the fold, `action` (`relaunch` with the `feedback` the agent gets, `close` or `abandon`).
Write the card in the user's language. When nothing is for the user, answer exactly `[rien]`, nothing else.
