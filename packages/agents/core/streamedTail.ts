// omac — the end of a long text an agent streams, as the chat's live bubble shows it.

const FENCE = /^\s*(`{3,}|~{3,})/;

// The last `limit` characters of TEXT, cut at the start of a line and told by a « … »; a code
// block the cut falls in is opened again, so the rest still reads as code.
export function streamedTail(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const from = text.length - limit;
  const lineStart = text.indexOf('\n', from);
  const at = lineStart < 0 ? from : lineStart + 1;
  let open = '';
  for (const line of text.slice(0, at).split('\n')) {
    const fence = FENCE.exec(line);
    if (fence && !open) open = fence[1];
    else if (fence && line.trim().startsWith(open)) open = '';
  }
  return `…\n\n${open ? `${open}\n` : ''}${text.slice(at)}`;
}
