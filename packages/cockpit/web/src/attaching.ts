import { t } from './i18n.ts';
import { type AttachedFile, messageWith } from './attachedFiles.ts';
import { setAttached, setDraft, ui } from './ui.ts';

export type Uploaded = { ok: true; line: string } | { ok: false; reason: string };

const attachedOf = (key: string) => ui.get().attached[key] ?? [];

function updateAttached(key: string, change: (files: AttachedFile[]) => AttachedFile[]) {
  setAttached(key, change(attachedOf(key)));
}

function dropPreviews(files: AttachedFile[]) {
  for (const file of files) if (file.preview) URL.revokeObjectURL(file.preview);
}

export function removeAttached(key: string, id: string) {
  dropPreviews(attachedOf(key).filter((file) => file.id === id));
  updateAttached(key, (files) => files.filter((file) => file.id !== id));
}

let attachedCount = 0;

// Each file shows as a chip of the draft `key` at once, uploads, then is ready to go with the next send or shows why it failed.
export async function attachFiles(key: string, files: File[], upload: (file: File) => Promise<Uploaded>) {
  await Promise.all(
    files.map(async (file) => {
      attachedCount += 1;
      const id = `attached-${Date.now()}-${attachedCount}`;
      const image = file.type.startsWith('image/');
      const chip: AttachedFile = { id, name: file.name || t('ask.the_file'), image, state: 'sending', preview: image ? URL.createObjectURL(file) : undefined };
      updateAttached(key, (list) => [...list, chip]);
      const result = await upload(file);
      const done: AttachedFile = result.ok ? { ...chip, state: 'ready', line: result.line } : { ...chip, state: 'failed', reason: result.reason };
      updateAttached(key, (list) => list.map((one) => (one.id === id ? done : one)));
    }),
  );
}

// The ready chips leave the draft with the text sent; they come back if it did not go.
export async function sendWithAttached(key: string, text: string, send: (message: string) => Promise<boolean>) {
  const ready = attachedOf(key).filter((file) => file.state === 'ready');
  updateAttached(key, (files) => files.filter((file) => !ready.includes(file)));
  const sent = await send(messageWith(text, ready));
  if (sent) dropPreviews(ready);
  else updateAttached(key, (files) => [...ready, ...files]);
  return sent;
}

// What the field `key` holds, sent: it empties at once, and takes TEXT back if it did not go and nothing was typed meanwhile.
export async function sendDraft(key: string, text: string, send: (message: string) => Promise<boolean>) {
  setDraft(key, '');
  const sent = await sendWithAttached(key, text, send);
  if (!sent && !ui.get().drafts[key]) setDraft(key, text);
  return sent;
}

// A message not delivered, sent again from the chat. Its refusal gave it back to the field `key`: when the field still holds
// it, it leaves as a send of the field does, not to go twice; anything else typed there stays.
export async function resend(key: string, message: string, send: (message: string) => Promise<boolean>) {
  const text = ui.get().drafts[key] ?? '';
  const ready = attachedOf(key).filter((file) => file.state === 'ready');
  return messageWith(text, ready).trim() === message.trim() ? sendDraft(key, text, send) : send(message);
}
