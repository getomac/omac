// omac — what an agent does now in one short sentence for the phone's live line (#1836): the iOS app's live activity
// and the Web Push live notification, on a lock screen. The verb of a tool is the cockpit's own (nowWords, the live line
// of the chat); unlike the chat, nothing technical shows: no command, no path, no query, at most a file's short name.
// Used by lib/phone.sh (`liveLine.ts`, the agent's activity file as JSON on stdin), which says the key in its language.

import fs from 'node:fs';
import { nowWords, toolName } from '../web/src/conversation/toolMatrix.ts';

// A file's name longer than this, or with a space, is left out: « Lit un fichier ».
export const FILE_MAX = 32;

export type Activity = { kind?: string; tool?: string; detail?: string };
// An i18n key (i18n/*.tsv) and its parameters.
export type LiveLine = { key: string; params: Record<string, string> };

const fileName = (name: string) => (name && name.length <= FILE_MAX && !/\s/.test(name) ? name : '');

export function liveLine(activity: Activity): LiveLine {
  if (activity.kind === 'thinking') return { key: 'phone.live.thinking', params: {} };
  if (activity.kind === 'waiting') return { key: 'phone.live.waiting', params: {} };
  if (activity.kind !== 'tool') return { key: '', params: {} };
  const tool = activity.tool ?? '';
  const words = nowWords(tool, activity.detail);
  if (words.verb === 'read' || words.verb === 'edit') {
    const file = activity.detail ? fileName(words.target) : '';
    return file ? { key: `phone.live.tool.${words.verb}_file`, params: { file } } : { key: `phone.live.tool.${words.verb}`, params: {} };
  }
  if (words.verb !== 'tool') return { key: `phone.live.tool.${words.verb}`, params: {} };
  if (tool.startsWith('mcp__')) return { key: 'phone.live.tool.mcp', params: { tool: toolName(tool) } };
  return { key: 'phone.live.tool.other', params: {} };
}

// The key, then each parameter as NAME=VALUE, one a line.
function main() {
  let activity: Activity = {};
  try {
    activity = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    activity = {};
  }
  const line = liveLine(activity);
  process.stdout.write([line.key, ...Object.entries(line.params).map(([name, value]) => `${name}=${value.replace(/\s+/g, ' ')}`)].join('\n') + '\n');
}

if (import.meta.filename === fs.realpathSync(process.argv[1])) main();
