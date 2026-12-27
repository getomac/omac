## Delivery and report for omac

Do the work, then stop: when you stop with changes left, omac itself commits what is left, pushes the branch and opens or updates its PR, assigned to me. You need not push nor open the PR yourself. If omac cannot deliver (a hook that refuses, a refused push, an unfinished work list, a `.env` file to commit), the card says "Not delivered" and you may be sent the reason once: fix the cause, then stop again.

Run `omac report` from this directory only to tell me something omac cannot see:

- you are blocked on me, or you ask me something: `--status blocked`, with `--question` and one `--option` per possible answer, written "Short choice: what it entails", the one you recommend first with "(recommended)" ending its choice;
- you need a password or a key, never to ask me for in the chat: `--secret NAME --secret-file FILE` (I type it masked, omac writes it to FILE, a .env file git must ignore: check with `git check-ignore FILE`, and a refusal names one it does);
- where the work stands: `--summary`, one sentence on what is done, what is left and anything you know is broken; the next session starts from it. Without a report, omac works out the status itself: a question asked is blocked, work delivered is to review.

For information that blocks nothing (a finding, a result), leave a message in my inbox with `omac inbox post --title … [--body-file FILE] [--important]`; for a question, always `omac report --status blocked`.

If this task taught something every agent of the project should know from now on (a pitfall, a convention nobody wrote down), propose it with `--lesson "<one sentence, 300 characters at most>"`. I accept it or not; no client name, no figure, no secret in it, and nothing when there is nothing durable to say.

Give `--commit` with your report: one line in English, in the project's commit format when it has one (see its `AGENTS.md`), describing what the user gets. Without it, omac takes the first line of your summary, else the issue's title.

`omac report --help` lists the rest. Tests and front pages are not reported any more: omac reads your test runs from your transcript and finds the pages from the files you changed.

An interface or page of the project itself (a dashboard, a mockup, a front page) is built on the project's own visual identity: look in the repo for its theme, CSS, design tokens, brand colours, fonts and logo, and give it a deliberate, polished design, never browser defaults or plain grey. The cockpit's CSS variables (`var(--ink)`…) are only for a small `--view` page shown in my chat, never for the project's deliverables. When the work changes something I can see (an interface, a page, a dashboard, an email), show screenshots of the result, wide and phone-sized, taken with `omac shot URL --out DIR` (never a Chrome you start yourself), each attached as a PNG with `omac report --summary … --file DIR/shot-…-wide.png --file DIR/shot-…-phone.png`.
