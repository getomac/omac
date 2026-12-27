// omac — a file joined to a chat message, from the task's chat: uploaded (POST /api/upload), then
// named in the message by the line its agent reads.
import { toast, upload } from '@omac/cockpit/web/api.ts';
import { chatLine } from '@omac/cockpit/web/attachedFiles.ts';
import type { Uploaded } from '@omac/cockpit/web/attaching.ts';
import { t } from '@omac/cockpit/web/i18n.ts';

export async function uploadFile(file: File): Promise<Uploaded> {
  let result: { ok: boolean; path?: string; output?: string };
  try {
    result = await upload(`/api/upload?${new URLSearchParams({ name: file.name })}`, file, file.type || 'application/octet-stream');
  } catch (error) {
    result = { ok: false, output: (error as Error).message };
  }
  if (result.ok) return { ok: true, line: chatLine(file.type.startsWith('image/'), result.path ?? '') };
  const reason = result.output || t('ask.file_failed');
  toast(file.name ? `${file.name} : ${reason}` : reason, true);
  return { ok: false, reason };
}

// A paste this long goes to the agent as a file it reads, not as text that fills its context.
export const PASTE_AS_FILE = 32 * 1024;

export const pastedFile = (text: string) => new File([text], `paste-${Date.now()}.txt`, { type: 'text/plain' });
