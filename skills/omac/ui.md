# Something the user sees

Source: prompts/report.md, packages/code/lib/proof.sh (cmd_shot), packages/code/lib/project.sh (project_claude_mcp, project_test_account)

When your work changes something the user can see (an interface, a page, a dashboard, an email):

- An interface or page of the project itself (a dashboard, a mockup, a front page) is built on the project's own visual identity: look in the repo for its theme, CSS, design tokens, brand colours, fonts and logo, for a deliberate, polished design, never browser defaults.
- The cockpit's CSS variables (`var(--ink)`…) are only for a small page shown in the user's chat (`omac report --view FILE`), never for the project's deliverables.
- To look at a page, use the browser omac gives you, the `mcp__omac-browser__…` tools. Never start Chrome or Chromium yourself (no script, no headless command): it outlives you and makes the machine swap.
- A page behind a login: when the project has a test account, your brief names its keys, and the browser types their values. Without one, say so and ask the user to put it in the project's settings (Projects › QA › Test account): you get it when your session is resumed. Never look for a password in the files, and never log in anywhere but on the local site and the preprod.
- Show screenshots of the result, wide and phone-sized, on the URLs `omac check` gives (see environment.md): `omac shot URL` takes both with a Chrome it stops after, and prints their paths. Attach each as a PNG:

```sh
omac shot "$URL/page" --out "$TMPDIR/shots"
omac report --summary "…" --file "$TMPDIR/shots/shot-…-wide.png" --file "$TMPDIR/shots/shot-…-phone.png"
```

The project's own `verify` skill, if any (`.claude/skills/verify/SKILL.md`), says how to open and capture your change: follow it.
