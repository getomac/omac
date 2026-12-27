# shellcheck shell=bash
# omac — the temporary folder of a browser omac starts for an agent. Sourced by bin/omac, and alone by browser-server
# (packages/code/lib/browser-server).

# Under an agent's TMPDIR (agent_tmpdir, named after its worktree), the sockets of Playwright and of Chrome pass the
# 104 characters a socket's path may have, and the browser does not start (#2055). Its browser gets this one instead, as
# its TMPDIR and for its profile; who makes it removes it. agent_browser_orphans finds a browser left behind by it.
AGENT_BROWSER_TMP=/tmp/omac-browser.
agent_browser_tmpdir() { mktemp -d "${AGENT_BROWSER_TMP}XXXXXX"; }
