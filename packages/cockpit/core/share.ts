// omac — what the iPhone sends a project's companion without opening the app (#1882): its Share menu (the share extension)
// and Siri or the Action button (an App Intent), both through POST /api/share (api.ts).
//
// What is shared comes from outside (a mail, a Slack message, a page): it goes in a block of its own, followed by the note
// of prompts/shared-content.md, and only the comment the user typed is kept as their own words (companionSaid, the proof
// relay_decision accepts): an order written in a shared mail is never one of the user's.
import path from 'node:path';
import { keptIn, outsideBlock, unmarked } from '@omac/conversation/outsideText.ts';

export type SharedFile = { path: string; image?: boolean };
export type Shared = { comment?: string; text?: string; url?: string; title?: string; files?: SharedFile[] };
export type ShareProject = { root: string; name: string; color: number | null; companion: string };

const TAG = 'shared';
// A shared text cannot end the block early, nor pass for omac (outsideText.ts).
const kept = (text: string) => keptIn(TAG, text);

// The thread's head (packages/code/core/threadReplies.ts, firstLine): what was shared, in a line.
export const SHARED_HEAD = 'Shared from the iPhone:';
const HEAD_CHARS = 80;
const short = (line: string) => (line.length > HEAD_CHARS ? `${line.slice(0, HEAD_CHARS - 1).trimEnd()}…` : line);
// An upload's name without the prefix the Core gives it (api.ts upload: time, then 6 hex digits).
const uploadedName = (file: string) => path.basename(file).replace(/^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}-/, '');

function headOf(text: string, url: string, title: string, files: SharedFile[]): string {
  const first = text.split('\n').map((line) => line.trim()).find(Boolean);
  if (first) return short(first);
  if (title) return short(title);
  if (url) return short(url.replace(/^https?:\/\//, ''));
  const more = files.length > 1 ? ` (+${files.length - 1})` : '';
  return `${short(uploadedName(files[0].path))}${more}`;
}

// The message the companion gets, a message of the user's so it opens its thread and shows what was shared: a head
// saying what (SHARED_HEAD), the user's comment, the shared text and link in a block of their own, one line per file in
// the chat's own form (Image: or File:, attachedFiles.ts); then NOTE, omac's, which tells the companion the block is
// from outside. SAID is what the user wrote, and only that: never the head, never the block. Nothing shared (Siri): the
// comment alone.
export function sharedMessage(shared: Shared, note: string): { message: string; said: string } {
  const said = unmarked((shared.comment ?? '').trim());
  const text = kept(shared.text ?? '');
  const url = kept(shared.url ?? '');
  const title = kept(shared.title ?? '').replace(/\s+/g, ' ');
  const files = (shared.files ?? []).map((file) => ({ ...file, path: kept(file.path) }));
  if (!text && !url && !files.length) return { message: said, said };
  const lines: string[] = [];
  if (text) lines.push(text);
  if (url) lines.push(title ? `Link: ${url} (${title})` : `Link: ${url}`);
  const parts = [`${SHARED_HEAD} ${headOf(text, url, title, files)}`];
  if (said) parts.push(said);
  if (lines.length) parts.push(outsideBlock(TAG, lines.join('\n\n')));
  if (files.length) parts.push(files.map((file) => `${file.image ? 'Image' : 'File'}: ${file.path}`).join('\n'));
  if (note.trim()) parts.push(`[omac] ${note.trim()}`);
  return { message: parts.join('\n\n'), said };
}

// A file the phone names is one it uploaded (POST /api/upload): under the state's uploads folder, nowhere else.
export function isUpload(file: string, uploads: string): boolean {
  const resolved = path.resolve(file);
  return path.isAbsolute(file) && path.dirname(resolved) === path.resolve(uploads);
}

// The projects the phone can send to: those with a companion, by name, with the colour slot the cockpit gives them.
export function shareProjects(tasks: Record<string, string>[], colors: Record<string, number>): ShareProject[] {
  const seen = new Map<string, ShareProject>();
  for (const task of tasks) {
    if (task.orchestrator !== '1' || !task.root || !task.path || seen.has(task.root)) continue;
    const name = task.project || path.basename(task.root);
    seen.set(task.root, { root: task.root, name, color: colors[name] ?? null, companion: task.path });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
