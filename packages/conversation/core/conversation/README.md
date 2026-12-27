# packages/conversation/core/conversation/

An agent's conversation, server side: reading a Claude Code transcript
as messages, and sending a client only what changed of them. OMAC's
cockpit uses it, and another app can copy this folder as is.

**Rule: no dependency on the rest of OMAC.** A file here imports only from this
folder and from `node:`. `isolation.test.ts` fails otherwise (it checks
`packages/cockpit/web/src/conversation/` too). What depends on OMAC comes in as a parameter.

## Interface (`index.ts`)

- `TranscriptReader(file, kind, root, sidechain?, plansFallback?)`: `read()`
  gives `{ reset, data: { source, file, messages } }`. It keeps the inode, the
  offset and the parser's state per file, so a change parses only the lines
  appended. `kind` is `claude`, `codex` or `stack`; `plansFallback` is the
  plans folder of the Claude account when the file is not under its `projects/`.
- `Message`, `Transcript`: the messages (id, role, text, detail, time, failed,
  plan, todos…); the format is described at the top of `transcript.ts`.
- `showsInChat(line)`, `lastLines(lines, bytes)`, `plansFolder(file, fallback)`:
  which lines of a Claude transcript are worth parsing.
- `fileStamp(file)`, `fileChanges(file)`: following a file as it grows.
- `chatDelta(sent, messages)`: what to drop, keep and append to the messages
  already sent to get the new ones.

The `transcript` command (`packages/conversation/core/transcript.ts`) stays in OMAC: it gives the reader
OMAC's plans folder and re-exports this module.
