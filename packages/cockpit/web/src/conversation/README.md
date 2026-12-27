# packages/cockpit/web/src/conversation/

The conversation with an agent, in the cockpit: a pure view of `Message`s and the
field to write in. OMAC wraps it (`Chat.tsx`, `Detail.tsx`), and another
app can copy this folder as is.

**Rule: no dependency on the rest of OMAC.** A file here imports only from this
folder and from `react`: no store, no `api.ts`, no `i18n.ts`, no `Button`.
`packages/conversation/core/conversation/isolation.test.ts` fails otherwise. The styles are the global
ones of `packages/cockpit/serve/web/app.css` (`.msg`, `.bubble`, `.journal`, `.composer`…), plus the
`.css` files here.

## Interface (`index.ts`)

- `TranscriptRows({ messages, lang })`: the thread, read-only: bubbles, tool runs
  folded into a line, plans, sub-agents' hand-backs, `!` command outputs,
  Markdown. `Row`, `Plan` and `entriesOf` are its parts.
- `AgentSteps({ group })`: what the agent does, a line per call, folded in one line once
  over; `stepGroups(entries, work, leaves)` (`steps.ts`) makes its groups, `StepKeys` keeps
  the one under way in place.
- `Row` slots: `turnActions` (buttons under your message) and `stateActions`
  (buttons beside a pending message's state); `ShellSend` (context) gives a
  command's output a "Send to the agent" button.
- `IssueLinks` (context): the host gives the project of the conversation
  (`IssueScope`: its root, its GitHub repository, its tasks) and how a task
  opens; a `#N` outside code then links to the task that carries issue N, else
  to the issue on GitHub, and stays text without a repository (`issuePieces`,
  `issueRefs.ts`).
- `Scroller`: the scrolling box, which glides to its end while you are there (`glider`,
  `stick.ts`), with the
  swipe that shows the times on a phone.
- `Composer`: `.composer`, `#draft`, `.send`; `before`, `above` and `after` (at
  the end of the quick replies) take what the host adds (attach button, a panel,
  its own quick buttons). Enter sends, except on a touch screen (`pointer: coarse`)
  where it only breaks the line: `submitsOnEnter` and `touchScreen` (`sendKey.ts`).
  `commands` (`{ name, about }[]`, the host's to load) opens the `/` menu
  (`.slash-menu`) while the text starts with `/` and has no blank: ↑/↓, Enter or Tab
  puts `/NAME `, Escape closes it; `slashMatches` and `parseSlashCommands` (`slash.ts`).
- `visibleMessages`, `bottomWorkList`, `frozenLists`, `agentAnswered`,
  `streamSettled`, `streamedText`, `chatLayout`: pure helpers on `Message[]`. `entriesOf`
  (`entries.ts`) gives the same `Entry` object for the same message with the
  same tools, so the memoized rows keep their nodes when a message is appended.
- `applyDelta(shown, delta)` (`delta.ts`): the messages once a delta of the server's `chatDelta` is
  applied, null when they are not the ones the server has (read them all again).
- `Row`'s `latest`: the last message of the thread is never folded; a long one before it is cut
  where its Markdown still reads (`folded`, `fold.ts`).
- `Now.text` with `Now.textSince` on a tool or a thinking: the text the agent
  wrote before it, shown above the step under way until the transcript shows it
  (`streamedText`).
- `Now.settling`: the turn ended but the transcript does not show the streamed
  text yet; `StreamedBubble` stays until the host clears it.
- `Writing` (`streaming.ts`): a text being written out word by word, the live one
  (`StreamedBubble`) then its message (`Row`'s `writing`), which goes on where it was.
- `copyText(text)` (`clipboard.ts`): puts a text on the clipboard, with a hidden field and
  `execCommand` where the Clipboard API is missing (plain http); `Markdown`'s code blocks use it
  for their copy button.
- `configureText({ t, tn, language })`: the host's translations. Without it the
  view speaks English (`text.ts` lists the keys it uses).

What is OMAC's (reports, contract, sub-agents' cards, pending messages, the store)
is built in `Chat.tsx` around the view and injected as children and slots.
