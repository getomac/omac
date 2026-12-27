# Keybindings

Generated with `omac keys --md` from `keys/omac.keys` and `keys/board.keys`.

## OMAC's commands

`omac keys --bindings` prints them for a window manager to bind.

| Key | Action |
| --- | --- |
| ⌥D | Dashboard |
| ⌥H | The next thing that waits on you, opened on the board |
| ⌥I | GitHub issues |

## Board, in the browser cockpit

`omac serve` binds these from `keys/board.keys`; **?** lists them in
the page. None acts while you type in a field, but for esc (it leaves the
field) and the ⌘ / Ctrl ones.

| Mac, iPad | Linux | Action |
| --- | --- | --- |
| **↓** **j** | **↓** **j** | Next card |
| **↑** **k** | **↑** **k** | Previous card |
| **←** | **←** | Previous view |
| **→** | **→** | Next view |
| **⏎** | **⏎** | Open the card: its chat, the PR or the issue; on an open issue, start it |
| **space** | **space** | Open or close the card |
| **esc** | **esc** | Leave the field, then close the card |
| **h** | **h** | The task's chat, open or closed |
| **d** | **d** | The task's diff |
| **f** | **f** | Reply, or send more work to the agent |
| **1–9** | **1–9** | Pick a choice of the agent's menu |
| **⇧↑** | **⇧↑** | ↑ in the agent's menu |
| **⇧↓** | **⇧↓** | ↓ in the agent's menu |
| **x** | **x** | Interrupt the agent (esc) |
| **s** | **s** | Ship: push and open the PR |
| **⇧S** | **⇧S** | Ship as a draft PR |
| **m** | **m** | Merge the PR |
| **c** | **c** | Clean up a merged task, or close an issue |
| **p** | **p** | Pin or unpin an issue in Next |
| **⌥↑** | **Alt+↑** | Move an issue up in Next |
| **⌥↓** | **Alt+↓** | Move an issue down in Next |
| **a** | **a** | Assign the issue to you |
| **r** | **r** | AI review of the PR |
| **o** | **o** | The PR on GitHub |
| **n** **⌘N** | **n** **Ctrl+N** | New issue |
| **/** | **/** | Search the cards, in every view |
| **@** | **@** | Filter by a project: pick it, ⏎ makes it a badge |
| **⌘1–9** | **Ctrl+1–9** | Send a quick reply |
| **⌘]** | **Ctrl+]** | Open the next thing that waits on you: an orchestrator, a task, a review |
| **⌘R** | **Ctrl+R** | Refresh now |
| **?** | **?** | These keys |
