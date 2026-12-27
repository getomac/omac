export type AttachedFile = { id: string; name: string; image: boolean; state: 'sending' | 'ready' | 'failed'; line?: string; reason?: string; preview?: string };

const LONGEST_EXTENSION = 8;

// A file's name as its chip shows it: at most `room` characters, its extension kept after the ellipsis (rapport-tres-lo….pdf).
export function shortName(name: string, room = 24): string {
  if (name.length <= room) return name;
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 && name.length - dot <= LONGEST_EXTENSION ? name.slice(dot) : '';
  return `${name.slice(0, room - extension.length - 1)}…${extension}`;
}

// The line a file uploaded for the chat adds to the message, which the agent reads.
export const chatLine = (image: boolean, path: string) => `${image ? 'Image' : 'File'}: ${path}`;

// The message sent: the text, then the line of each file ready to go (Image:/File: in a chat, its markdown in an issue).
export function messageWith(text: string, files: AttachedFile[]): string {
  const lines = files.filter((file) => file.state === 'ready').map((file) => file.line ?? '');
  return [text.replace(/\s+$/, ''), ...lines].filter(Boolean).join('\n');
}
