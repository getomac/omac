// omac — conversation: following a file as it grows and sending only what changed of its messages.

import fs from 'node:fs';

export type FileStamp = { key: string; file: string; ino: bigint; size: bigint };

export function fileStamp(file: string): FileStamp | null {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return { key: [file, stat.ino, stat.mtimeNs, stat.size].join(':'), file, ino: stat.ino, size: stat.size };
  } catch {
    return null;
  }
}

// What the chat has to change of the messages it was sent to get the new ones:
// drop that many from the head (the last 400 moved on), keep that many of the
// rest (a tool marked failed since is sent again), and append the others.
export function chatDelta(sent: any[], messages: any[]) {
  let drop = 0;
  if (sent.length && messages.length) {
    const first = messages[0].id;
    const at = sent.findIndex((message) => message.id === first);
    drop = at < 0 ? sent.length : at;
  }
  const kept = sent.slice(drop);
  let keep = 0;
  while (keep < kept.length && keep < messages.length && JSON.stringify(kept[keep]) === JSON.stringify(messages[keep])) keep += 1;
  return { drop, keep, messages: messages.slice(keep) };
}

// Tells whether a file changed since the first call, which only notes it.
export function fileChanges(file: string) {
  let last = fileStamp(file)?.key ?? '';
  return () => {
    const key = fileStamp(file)?.key ?? '';
    const changed = key !== last;
    last = key;
    return changed;
  };
}
