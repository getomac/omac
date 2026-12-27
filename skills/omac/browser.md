# The user's hand in your browser

Source: packages/code/lib/proof.sh (cmd_report), packages/code/core/browserGate.ts

A page asks for what only the user has (a code sent to their phone, a captcha): do not ask for it in the chat. Leave the page open where it waits, then ask and stop:

```sh
omac report --status blocked --browser --question "Can you type the code you received by SMS?"
```

They take over your browser from the cockpit, in the same session, and give it back: you go on from what `browser_snapshot` shows then. What they typed stays hidden from you; never look for it. They may also tell you to go on without.
